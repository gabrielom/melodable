# Instructions for Claude Code

## The spec

**`build_plan.html`** in this repo is the authoritative spec — open and read it before writing code. It contains the architecture, data models, code sketches, the Melodics design study, and the M0–M7 milestone roadmap with acceptance criteria.

`reference-prototype.jsx` (the plan calls it `PadTrainer.jsx`) is a **behavior reference only** — a working React prototype of the transport, scoring, and pad view. Port its *logic* into TypeScript in `src/engine/`; do not copy its React specifics or add React to this project.

Note where the app has **deliberately diverged from the plan**: the plan's adaptive/Auto-BPM tempo ramp was removed — tempo is set by hand on the bar's slider. All that is left of it is one rule, `clearsLesson` in `engine/advance.ts`: which run clears a lesson. Don't reintroduce automatic tempo changes.

## How to work

- **One milestone at a time.** M0–M7 — the plan's whole roadmap — are complete, and nothing is queued behind them. Work from here is whatever I ask for next: build it, stop, let me verify, then commit before moving on.
- Don't scaffold future milestones ahead of time. No placeholder files for M6–M7.
- After each milestone, state plainly what to click to verify it against the plan's acceptance criteria.
- Run `npm test` and `npm run build` before declaring a milestone done.

## Invariants — do not break these

1. **No Web MIDI.** Never call `navigator.requestMIDIAccess()`. Tauri renders in the OS webview (WebKit on macOS/Linux) which doesn't support it. All MIDI arrives from Rust as `midi://message` events via `src/composables/useMidi.ts`.
2. **`src/engine/` stays pure TypeScript.** No Vue imports, no DOM assumptions beyond Web Audio in `audio.ts`. Everything there must be unit-testable with Vitest. Add tests as you add logic.
3. **Grade timing against `MidiMessage.timestampMicros`** (from `midir`) and the `AudioContext` clock — never `Date.now()` or the moment a Vue handler happens to run.
4. **One engine, two views.** Pads and Piano must share the transport and scorer. They differ only in a renderer and a pitch→position mapping (`src/engine/pitch.ts`). If you find yourself duplicating scoring logic per instrument, stop and refactor.
5. **Keep the `midir` connection alive** in Tauri state (`MidiState` in `src-tauri/src/midi.rs`). Dropping it silently closes the port.
6. **Canvas for the falling-note lane**, driven by a single `requestAnimationFrame` loop reading the transport clock. Do not re-render Vue per frame.
7. **No `localStorage`/`sessionStorage`** for persistence — use the Tauri store plugin or SQLite (M7). This includes the theme, despite the design brief asking for localStorage.

## Conventions

- Vue 3 Composition API with `<script setup lang="ts">`; Pinia for state; `@/` aliases `src/`.
- Design tokens live in **two places that must stay in step**: `src/styles.css` (CSS custom properties, for the DOM) and `src/engine/theme.ts` (the same values as data, because canvas can't read custom properties). Change one, change the other. Don't introduce a new palette. These now supersede the palette in `build_plan.html`, which predates the trainer redesign. `theme.ts` carries **only what a canvas draws** — the window, the bar and the dialogs are the DOM's alone — while `styles.css` keeps the whole sheet, including the few a canvas alone reads (`--lane`, `--grid`, `--mini-off`, `--view-fill`, `--view-edge`, `--rate-late`), because a design handoff names a token by its CSS name.
- **What every renderer does the same way is written once**, in `views/lane-geometry.ts`: sizing the canvas (`fitCanvas`), a note's rounded box (`fillRounded`), the count-in (`paintCountIn`), the two type stacks (`MONO`, `SANS`), `noteInk`, the grid, the holds, the ribbon. Each had been copied into each renderer and the copies had begun to differ — the sheet's sizing compared the canvas's integer width with a fractional one, so on a display scaled by 1.25 or 1.5 it reallocated its canvas on every frame at most window sizes (a Mac's 1 and 2 never showed it). A change to one of these is checked by drawing fixed frames through all four canvases and comparing them with what they drew before, pixel for pixel; no unit test sees a canvas.
- **A dropdown's surface and its rows are global class names**: `.menu`, `.menu-head` and `.menu-row` in `styles.css`, with the `.tick` before a row's name. The bar's menus, the device menu and the key menu each had a scoped copy, and a change to one was a change to a third of the menus. Nothing else may use those three names. Where a menu hangs, and anything only one of them has (the VIEW menu's rule and greyed rows, the mixer's width, the key menu's scroll), stays scoped with its component, and outranks the global rule because a scoped selector carries its attribute. Checked by drawing every menu, open and with a row hovered, before and after: identical to the pixel.
- Two themes, `dark` and `light`, swapped by `data-theme` on `<html>` from `settings.theme`. Light is one flat grey, so on-states **invert** to a dark chip and every field needs the `--outline` hairline — a lighter fill reads as nothing.
- **Two colour languages, and a note wears exactly one.** The **instrument hues** name a lane or a pitch — *what* to hit. The **rating** colours name a result — *how well*. They share no value, so a dimmed target can never be misread as a judgement. `noteInk` (`src/views/lane-geometry.ts`) is the single place that decides, and every renderer goes through it. The switch is `resolved`, not which side of the playhead a note is on: a note sitting on the playhead has no result yet. During the count-in nothing is judged, so everything shows its tint.
- Rating colors live in the palette: `PALETTE[theme].rating[r]` (`src/engine/theme.ts`). Renderers read that, never a hardcoded rating colour.
- **Colour on the staff is three states, and they take the two systems away
  one at a time** (handoff 12, middle state reversed). `settings.colourMode` is
  `all | results | mono` and sets `LaneFrame.colourMode`; `noteInk` is still
  the single place that decides. `all` is the trainer's normal behaviour, both
  systems on. `results` drops the **hues** and keeps the **judgement**: plain
  `palette.txt` ahead of the playhead, timing colours behind it — what is
  coming reads as notation and nothing else, and how it went still reads at a
  glance, which is the state to sight-read in. `mono` drops both.
  **Scoring is untouched in every state**: the score row, the summary and the
  run history do not know this setting exists. `tests/note-ink.test.ts` pins
  all three in both themes, including that an unplayed note in `results`
  carries *no* lane tint in any strength.
  **The middle state is deliberately the opposite of what §1 describes.** The
  handoff calls it "targets only" — hues kept, judgement dropped — and it was
  built that way; the user has now said three times that what they want
  silenced on a staff is the pitch tint, not the mark. Their sentence is the
  spec: *"all the notes to the right of the playhead should have no colour,
  after the playhead they should all have timing colours."* Don't "restore"
  the handoff's reading without asking. `all` was checked at the same time and
  is **unchanged** — dimmed hues ahead, timing colours behind.
  Old keys migrate: `sheetInk: colour` → `all`, `sheetInk: mono` → `mono`, and
  `colourMode: targets` → `results` (same slot on the toggle).
- **The colour toggle's icon is a sample, not an abstraction** (§2). Three
  cells on the arrow pair's geometry, each holding three 2.5×9px bars drawn
  from the palette that state keeps: timing colours for `all`, the off grey
  for `mono`, and for `results` **one timing colour then two greys** — read
  the bars as three notes in time and the playhead sits a third along
  (`PLAYHEAD_FRAC`), so one bar in three is literally the coloured part of the
  staff. The handoff's own middle icon (two hues and a grey) went with the
  middle state's old reading, and `--swatch-blue`/`--swatch-violet` went with
  it: that state has no hue left to sample. Selected takes the segment's
  normal fill **plus a 1.5px ring in `--led1`**, the home screen's
  selected-card accent, and the first use of that accent inside a trainer
  control. **Not a solid accent fill** — drawn that way first, the amber
  background swallowed the amber bar inside the `all` icon (§3). The bar
  colours live in `styles.css` beside `--led*` rather than in `theme.ts`:
  they are chrome that samples the palettes, and the grey is a different text
  token in each theme.
- **The falling views never leave `all`** — strip a lane stack of its hues and
  nothing is left to tell one lane from another — which is why the toggle is
  sheet-only.
- **A lesson is a finite run, not an endless loop.** The pattern plays
  `lesson.repeats` times (built-ins are 16 bars, 39-55s) and then ends; the run
  is scored as a whole, and one clean run clears it.
  `lessonRepeats` derives a count for imported clips that don't state one.
  The overview strip spans the whole run, which is what makes its viewport
  rectangle a meaningful slice rather than the entire width.
  **A cleared run shows its summary first, and leaving that is what moves the
  library on** (the user's answer, 25 Dec 2026; `leave` in `useTrainer`,
  `runResult.cleared`). The run's end used to select the next lesson itself,
  and the lesson changing put the finished run away before it was drawn: the
  best runs were the ones with no result screen, only a toast. The summary is
  the same as any other run's, with `LESSON CLEARED` in the header's one slot
  — ahead of `NEW BEST`, in the amber a song's completed section wears and
  for the same reason. `RUN AGAIN` is not leaving: it plays the same lesson,
  and what counts then is how *that* run ends. ✕, on the sheet or in the bar,
  is leaving, and home has the next card chosen. The flag is **not drawn** in
  Claude Design.
- Lane identity is a **hue from the fourteen** (`hueOf`), indexed by the lane's position on screen — not by pad number or pitch, so a lane keeps its colour between lessons. Pads walk the list in order; piano starts on the cool end (blue, violet, bronze, teal) so a chord reads as separate voices. The **dimmed** value is derived, never authored: `mix(hue, field, 0.60)` in dark against `#0d0d0e`, `0.35` in light against `#cccccc`. That reproduces the design's own dimmed column for all fourteen in both themes, and `tests/theme.test.ts` pins it. A lane's strip, its lit mini-grid cell and its unplayed notes are all that same dim tint; full strength means the lane is sounding *now*. This supersedes the old 8-colour LED set, three of which doubled as rating colours.
- `--led0..2` in `styles.css` are **not** lane identity — they are chrome accents (the device dot, the resume flag, the monitor's source dots) and are deliberately not mirrored in `theme.ts`. **One exception**: `--led1` is mirrored as `palette.accent`, because the loop region is edged in it on the overview's canvas and canvas cannot read a custom property. Keep the two in step like every other token.
- Respect `prefers-reduced-motion`; keep controls keyboard-focusable.
- **A strike that hits nothing is a wrong note, and it is charged.** One rule
  covers both cases: a lane the lesson never asks for has no targets at all,
  and a lane it does ask for struck far from any of them has none near enough.
  `Scorer.hit` returns `hit | wrong | ignored`. A wrong note adds to the
  accuracy denominator with no points and breaks the combo, and is counted
  **outside `tally`** for the same reason holds are — the tally answers how the
  *lesson's* notes went, and this was not one of them. **`WRONG_GRACE` is what
  stops one mistake being billed twice:** a note struck 150ms late grades as
  nothing and its target is swept as a miss a moment later, so calling the
  strike wrong as well would take two zeros for one error. Inside the grace the
  strike is `ignored` and costs nothing — **but it still draws its dot.** The
  grace is a scoring rule, not a reason to hide the strike: the eye wants to
  know *where* it landed, and for an attempt that is the gap between the dot
  and the notehead beside it — the timing error, drawn. The check looks at targets *regardless of
  `resolved`*, because by the time a late strike lands its target has usually
  been swept already — that is the case the grace exists for. A consequence
  worth knowing: in a lane whose notes are closer together than twice the
  grace, no strike can ever be wrong, which is right — "completely out of time"
  has to mean completely.
  **In a pads lesson a hardware note no pad answers to is such a strike, on a
  lane of its own** (`padLaneOf`, `engine/gm.ts`). A pads lesson's lanes are
  pad indexes, 0 to 15, and note numbers start at 0 as well: handed to the
  scorer under its own number, each of the sixteen lowest notes of the range
  *was* a pad — note 12 struck on the beat was graded as the kick (reproduced,
  3 in 3). An unmapped note is negative now, so it is nobody's lane and still
  wrong, and its note-off closes the same lane. `noteOn` used to call this
  case "a no-op"; it never was.
- **The run takes strikes from one loose window before its first beat**
  (`inRun`, `engine/scoring.ts`), judged on the strike's own time. Nothing is
  judged in the count-in — but the count-in, for a strike, ends where the
  first note can first be graded, not on the beat. The gate was
  `transport.position(now).countIn` at the moment the handler ran: a first
  note struck even a few milliseconds early arrived while the transport still
  said count-in and was **thrown away**, and the note it was aimed at was
  swept as a miss a tenth of a second later. Most lessons start on their first
  beat and about half of all strikes are early, so that was the first note of
  roughly every other run. Reproduced in the app before it was changed (Tauri
  bridge faked, First Chords, C4 struck 45ms early): graded 0 times in 5
  before, 5 in 5 after. A strike in that last tenth of a second which hits
  nothing is a wrong note like any other; anything earlier is still the
  count-in and costs nothing.
- **A song is lessons arranged into steps, and the steps stay lessons.**
  **Every song comes as a song file built into the app** (the song-file entry
  below). **Edit mode no longer makes or unmakes songs** — the user's word of
  23 Dec 2026, once songs came as files. Handoff 14 (11l) drew combining
  there and it was built: a dashed pick slot in each card's corner, amber
  corner stamps (`A`–`D`, `FULL` on the last pick) and `PICK n` tags, a song
  name and `COMBINE · N` in the head, and `SPLIT` on a song's card. All of it
  is gone. A song an older build stored under `courses` is **no longer
  read**: its lessons are cards on home again, and the key and those songs'
  progress are left in the store unread rather than deleted — deleting is
  what cannot be undone, and unread, going back to a build that combined
  brings them back. Don't bring combining back without asking.
  **Edit mode — the pencil on the home bar —** edits cards and deletes
  imported clips, and **nothing of it is drawn on home until it is on** (the
  user's rule, first for a `COMBINE` text button, which then became this icon
  at their request: a symbol, not a word). The pencil is ours, drawn in the
  bar icons' own terms (16-unit box, 1.5 stroke, round ends), and takes the
  standard `.ico.on` chip. With it off, home is pixel-identical to what it
  was before songs existed (checked against the old build side by side). In
  the mode every card becomes a form — see the next entry. A step is called
  what its song file names it, or by its place where the file names none
  (`stepLabel`). One song is one instrument, and a lesson belongs to one song
  at most. The rules are pure in `engine/course.ts`, kept in
  `stores/courses.ts` (`courseProgress`, what the player did with a song, and
  `builtinSongEdits`, what they renamed it). **The trainer, the scorer and
  the run history never learn a lesson is a step** — `finishRun` records
  progress beside history and the summary is handed a `StepReport`; nothing
  else changes.
  **A pass is stored, never re-derived from history.** History keeps the last
  `MAX_ATTEMPTS` runs, so a passing run would eventually fall out of it and
  the step would quietly re-lock. `courseProgress` keeps the best
  *qualifying* run per step, and it only goes up.
  **Qualifying means the lesson's own tempo or faster** (`qualifies`, which
  `clearsLesson` asks of a run too) — the user's decision. A slower run is recorded
  in history like any other and says `PASSES COUNT AT <bpm> BPM` rather than
  a bare "try again", because the fix is different.
  **The mark is judged on the number shown** (`passes`): the summary rounds, so
  79.6% reads `80`, and refusing it beside a mark of 80 would have the screen
  arguing with itself.
  **So is the tempo** (`shownTempo`, a tenth of a BPM, which is what the bar
  reads and what `qualifies` compares). Ableton Link carries tempo as whole
  microseconds a beat, so Live at 78 BPM reaches a peer as 77.99998: the bar
  said `78.0`, the run was compared at 77.99998, and a clean run at the
  lesson's own tempo neither cleared the lesson nor passed the step — at any
  tempo that does not divide sixty million, which is most of them (reproduced
  with a faked session: `Run complete — 97%` before, `Lesson cleared at 97%`
  after). The follower's 0.01 BPM deadband hid it whenever the trainer was
  already at the lesson's tempo, so it showed only when Live's tempo was set
  *after* the lesson was opened. The summary's tempo is the bar's too, where
  it used to round to a whole number and could name a tempo the run was then
  told it had not reached — **the bar's as the run ended** (`runResult.bpm`,
  kept with the result). The results were handed the bar's live tempo, and
  on a song's steps screen the bar stays in reach beside them: a tempo
  dragged there, or sent by Link, rewrote the tempo of a run already over,
  under a flag still judged at the old one.
  **Nothing is locked; 80% only marks a section complete** — the user's
  rule. The first version opened steps one at a time behind the one before;
  they asked to move between sections freely, so `StepState` is `passed |
  todo` and there is no locked state anywhere. The song's order decides one
  thing only: the **suggestion** (`suggestedStep`), the first section not yet
  complete — ringed in amber, and what the main buttons offer. Don't bring
  gating back without asking. The mark is `PASS_MARK`, and every `80` the
  screens show is `PASS_PERCENT` read off it — the captions, and the tick on
  each step card's best bar — where each had been typed in by hand.
  **Opening a song puts up its steps screen** (turn 14 of the design canvas,
  14a–14c, built 23 Dec 2026 at the user's request; `SongLightbox` and the
  summary's stepper `SongProgress` are gone). The user's brief, Melodics as
  the model: the song's progression as a **column down the right** of the
  trainer, full height, step by step; **✕ goes back to it, not home**; and
  the space beside it shows **what to learn first** — the step written out,
  to play the keys before the run. `openSong` selects the suggested step and
  puts the screen up; a run hides the column (`watch(playing)` clears
  `onSteps`) and the end of one brings it back. Only ever up for a step of a
  song (`stepsShown`): a plain lesson has no steps to show.
  **The column** (`StepsColumn`, `components/steps.ts` for what it says) is
  one card a step in the order the song is learned — a song file's
  exercises a card each ("G left hand"), a piano part whose file states no
  hand three (`Part B · right hand`, `· left hand`, `· both hands`, a gap
  before each part), a pads part one, named after its lesson. A card: the
  name, the best run, what to listen for (a named step's or a pads lesson's
  hint; for a step its file leaves unnamed, `describeStep`, what that hand
  plays), hand · tempo ·
  length, the best bar with the amber tick at `PASS_PERCENT`, and a status.
  The selected card is centred, larger and full ink; the rest dimmed; the
  suggestion keeps the `--led1` ring. Its head says **`PASSED n / N`: parts
  complete, not which step this is** — the design drew the count bare and
  the user read it as a position, so the word is there to say which. **No
  numbered rail**: the design had one beside the cards (1, 2, 3, dark when
  passed); the user took it out as saying nothing the count and the cards
  do not. Its foot is the green `START <step>` with `SPACE`, and `↑ ↓ CHOOSE
  A STEP` / the ✕ hint. **↑ and ↓ choose a step** from anywhere on the
  screen, unless a field or the tempo readout wants the arrows.
  **The step written out** is the learn view (`engine/learn.ts`, pure;
  drawn by `views/sheet/LearnSheet.ts` in SHEET and PAGE, and by the roll's
  **still page** in ROLL, both orientations). The step's pattern once, with
  a repeat sign and `×N` for the times the run plays it, the other hand of a
  one-hand step grey as in a run; a short step written large (`LEARN_SCALES`
  1.3) across the pane, a long one at the sheet's own size in lines down it,
  scrolling. **Every line is engraved by `SheetStaff`'s page API**, as the
  page view's are — one engraver. Drawn from the trainer's one rAF loop
  (`learnFrame`, `now` and `absBeat` 0), with DOM captions over the canvas
  whose heights reach the renderer as `learnInsets`. **A pane too narrow for
  one bar at its natural spacing writes the step smaller rather than crush
  it** (`learnScale` asks `squeezed` of each size, down to
  `LEARN_MIN_SCALE`): with the results and the steps both up at the 1050
  floor the music has under 300px, and the first build closed a bar of
  eight quavers into 55px on top of its own clefs. **The captions and tools
  over it are clipped to their box, and the toast to its stage**: with the
  monitor up as well the stage is 102px at the floor, and the two buttons,
  which do not shrink, were drawn across the results column. **The monitor
  stays up there** (the user's answer, 25 Dec 2026, over putting it away while
  the results and the steps are both up): it is a tool for checking a device,
  and one click closes it. Margins shrink with the pane too
  (`MARGIN_X_SHARE`, `STILL_MARGIN_SHARE`).
  **In PAGE the step is written in the page's own spacing** (24 Dec 2026):
  `BY TIME`, or `AS PRINTED` as the run's pages will be. It was spaced by
  time whatever the menu said, so with `AS PRINTED` chosen the step beside
  the steps and the pages of its run were two different settings of one
  music — the gap the user was told of after PR 6 and 7 merged, and asked
  about. **The page's own rule and its own function** (`learnPrintedLines`
  hands `learnLines`'s answer to `setPrintedLines`): the same lines at the
  same size, so switching spacing never moves a bar to another line nor
  changes the size the step is written at, and only the notes move along
  each. The size and the lines are still chosen from the by-time set
  (`learnScale`, `squeezed`); a one-line step held at `LEARN_MAX_BEAT` keeps
  its width and its place in the middle of the pane. LISTEN's playhead keeps
  pace with the notes as the page's does (`learnPlayheadX`, which is the
  page's `printedPlayheadX` on a printed line and the steady one otherwise),
  and NOTE BY NOTE's stands on the onset it waits for. **No line ends past
  the pane** (`closedUp`): where a line's ink alone is wider than its room
  the page lets it run into the paper's margin, and a pane has the canvas's
  edge there. Such a line is closed up to the pane's edge, every place on it
  nearer its first barline by one share, so it is still the line as printed,
  only tighter — what an engraver does with a crowded line. The review of
  this change found it, two readers apart: the performance El Día's Mambo
  at 1160×760 ran its sixth line 60px past the column with no closing
  barline, the whole song four lines of 85 at 1452×900, and the one-bar
  steps by the width of the dots alone on a narrow pane (seen in the browser
  before, gone after). **Not** set by time instead, which would leave one
  line in the other spacing and, for the one-bar steps, quietly do nothing;
  and **not** written smaller, which was tried in review: the size jumps
  (1.00 to 0.60 at one width) and some lines still overran. That Mambo line
  closes up by under a tenth, which the air between two columns' ink
  (`PRINT_INK_AIR`) still covers. **Checked again after it was built, by a
  reader set to break it**: every piano step of both songs at 123 pane
  widths from 280px to 1500 and three heights, 546,723 lines of which 4,211
  are closed up (4,175 before a tie had its room, below), and none ends past
  its pane; the least share anywhere is 0.87 (the complete performance
  song's bars 253-254 in a 400px pane). A
  pane under 280px is only reached with the results, the steps and the
  monitor all up, where it is the window less 960 (90px at the floor): there
  the share falls to nothing, by time is as crushed, and neither spacing can
  write a bar. What that pane should show is undrawn. **The repeat sign's dots are ink
  before the closing barline**, which a page never has: `setPrintedLines`
  takes `endInk` (the engraver's `pageRepeatInk`) for the last line's last
  bar, so the last note keeps clear of them, and a page passes none.
  `barColumns` sorts the engraver's columns into bars for the page and the
  step alike. **SHEET and ROLL stay by time**, with `AS PRINTED` still the
  page's setting: the sheet is spaced by time until it can be printed too,
  and a roll has nothing to print (`learnFrame`'s `printed` is `pageOn` and
  the setting). The run's page in both spacings, the sheet, the roll and
  the steps screen in `ROLL`, `SHEET` and `PAGE` by time were drawn against
  `main` and are identical (254 screens, a dozen or so of them off by 2
  levels at most in the DOM keyboard's labels, which `main` drawn twice
  shows too) — the steps screen in `SHEET` with `AS PRINTED` still the
  page's choice among them, which is the one state the `pageOn` half of
  that rule decides.
  **Not drawn**:
  it applies turn 13's agreed spacing to turn 14's agreed screen, and no
  frame shows the two together.
  **Nothing on it is graded.** A key played there lights and sounds and
  never reaches the scorer (`strike` with no run going is `practise`).
  **LISTEN** plays the step once at the bar's tempo (the lesson's, unless it
  was moved), both hands in the guide's voice (`playLane`), the keys lit as
  they sound
  (`soundingAt`, held at least `LIT_MIN_BEATS`, dark `LIT_GAP_BEATS` before
  a repeat), a playhead and the staff's rings under the notes; it stops by
  itself at the end without cutting the last chord, and Esc or the button
  cuts it. **It is queued from its playhead and never from behind it**
  (`tickListen`), by the transport's own rule: with the window covered the
  frames stop and the clock does not, and the first frame back was handed
  every note of the gap to sound at once, which the audio engine does. A
  window covered for the whole of it used to come back to the step played
  in one burst. **NOTE BY NOTE** (`NoteByNote`) rings the next onset on the staff
  and on the keys (`cuedKeys`, `--led1`) and waits: every key of it moves
  on, in any order; a wrong key only lights, and the ring waits; after the
  last it starts again. `NOTE k OF n` says where. The two are exclusive,
  and Start ends either. **DEGREE is greyed** while the step is written out
  in SHEET or PAGE — the page engraver has no degree row (12f is parked) —
  and **LOOP** on the whole steps screen, a region being a run's.
  **✕ goes back one level** (`back`): from a run, stopping it, to the steps;
  from the steps to the lessons; with a run's results up, it puts them away
  first. **Esc is ✕ when nothing is playing** (after putting away LISTEN or
  NOTE BY NOTE, the innermost things there), and stops a run as always.
  **A run's results stand in a second column glued to the steps column's
  left**, the same 340px (`RunSummary layout="column"`; the user, 23 Dec:
  option A of 14d, "not a lightbox… two columns… rearranged" top to bottom).
  The body grid is `stage | results | steps | monitor` (`bodyColumns`). In
  order: the header and its flag, the score with `PREV`/`COMBO`/`WRONG`, the
  step's name and facts, the tally bar and legend, then **two figures one
  above the other** (`RunFigure`): the run history at 300 wide
  (`COLUMN.plotEnd`), and the weakest lanes on the same 0–100 scale
  (`COLUMN_LANES`, no divider). The steps column beside it **is** the song's
  progress, so the results have no stepper. The buttons hold at its foot
  and the rest scrolls under a fade on a short window. **Nothing in that
  scrolling body may shrink** (`.rbody > * { flex: none }`): it is a column
  flex box, and where the body was shorter than its contents — a window 780px
  tall and every shorter one measured, though not one of 900 — the two
  children with nothing in them, the tally bar and the hairline, gave up
  their whole height first and were simply not drawn. **A flag too long for
  the header's line takes the next one**: a built-in song's step names are
  long, and `<STEP> PASSED` beside the title squeezed the title to an
  ellipsis in 340px. **NEXT opens the
  next step written out, not its run** (14b) — always on offer, the main
  button once this step is passed; Space runs this one again; `✕ BACK TO
  THE STEP` parks. A plain lesson's run still ends on the sheet over the
  lane, unchanged: the trainer in every view and theme and that sheet were
  checked pixel-identical to `main` before this was committed.
  **`park()` is where a run is cleared, and it clears all of it**: the held
  frame, a finished run's results, the overview strip's ratings, the
  wrong-note dots, the counters. `play` and a lesson change call it rather
  than keep a list of their own — the lists had drifted, and the one `goHome`
  used cleared the results and not the strip, so a lesson left with its
  summary up, or stopped part-way, came back with the old run's ratings
  still on its strip (seen in the browser before and gone after). So leaving
  a summary and coming back does not bring the old one back up (the same fix
  as `39c4e5c` on the unmerged sustain-pedal branch). **`runComplete` is
  `runResult !== null` and nothing else**: it was a flag kept beside the
  result, and two things that mean one fact can disagree.
  On home a song stands where its first step would be and its steps are not
  drawn. **A song's card is its full song's card, unchanged** — no strip, no
  step count, no progress line; that was built and removed at the user's
  request, and the card was checked pixel-identical to the full song's card,
  **except that it carries the song's own name and description**, which edit
  mode can rewrite. Where it leads changes too: it opens the song's steps
  screen.
  Progress is shown on the steps screen and nowhere else. The bar's
  `LESSONS` figure counts cards, so a song once. **Every step keeps its run
  history** in the results — the user's rule: every section is a lesson with
  a history of its own, and whether you are getting better at *this part* is
  still the question. `useSheetFit` warns in the dev console the moment the
  summary sheet outgrows the room under the bar at the window floor.
  Completing a section
  (`PART C COMPLETE`, or `SONG COMPLETE` for the last one, whichever that is)
  outranks `NEW BEST` in the header. A step is passed and never *cleared*, so
  leaving its results never moves the library on, and outside a song `advance`
  skips over steps, which are reached only through their song.
  **Neither the section states nor the flags wear a rating colour**: green
  and red judge a *run*, and a complete section is not one. A passed card
  says `PASSED` in the quiet ink, the suggestion wears `--led1`'s ring, the
  rest are plain; the header's song flags and `JUST PASSED` are `--led1` too.
  **Not designed, and wants drawing**: a pads song's steps screen shows the
  parked pads lane beside the column (the learn view is piano only), and the
  learn view's smaller sizes on a narrow pane.
- **Edit mode edits a card's name, description, tempo and key** (the user's
  list; a song's card has no tempo, below), in place: the card turns into fields where its text sits, at its
  size, so it keeps its shape. It is a `div` while editing, since a `button`
  cannot hold fields. **Every field commits when it is left, or on Enter** —
  not per keystroke, which would rebuild the trainer on every letter. The
  rules are pure in `engine/lesson-edit.ts`: a name cannot be emptied (a
  nameless card cannot be told apart), a description can; tempo is rounded
  and clamped to `TEMPO_MIN`..`TEMPO_MAX`; key is fifths -7..7, or `AUTO`,
  which hands it back to the notes and names what it would read them as.
  The notes, bars and instrument are the material and are **not** editable.
  **A field left holding nothing usable keeps what the card had, and is put
  back to it** (`editName`, `editTempo`). A cleared tempo field is not a
  number — but `Number("")` is 0, the clamp brings 0 up to `TEMPO_MIN`, and
  so clearing the field and clicking away set the lesson to **40 BPM**
  (reproduced in the app). `tempoFromText` is the one reading of a typed
  tempo, and says null for a blank. The field is rewritten by hand afterwards
  because its value is bound one way: an edit that changes nothing re-renders
  nothing, so `999` typed over a lesson already at 240 went on reading `999`,
  and a blanked name went on reading blank over a name that was kept.
  **An edit replaces the lesson object**, and the trainer now resets on the
  lesson's identity rather than its id — a new tempo only reaches the
  transport through `resetForLesson`, so resetting on the id alone left an
  edited lesson playing at its old tempo. Edits happen only on home, where
  nothing is playing, so the reset costs nothing.
  **A built-in is edited by overlay** (`builtinEdits`, laid over the code's
  lesson on every launch, since built-ins do not live in the store); an
  import is simply saved as edited.
  **`AUTO` on a built-in hands its key back to the code, not to the notes**
  (`mergeBuiltinEdit`, and `autoKeyOf` for what the row names). A song
  file's sections carry the file's key as `authoredKey`, because a bar or
  two cut from a song cannot be read for it. `AUTO` used to store "no key"
  over that, so one click on a built-in song's card left all nineteen
  sections to their own notes — eleven changed signature, the G bars to no
  flats — and the menu's `AUTO` row promised `Eb maj` while doing it. For a
  built-in, `AUTO` now takes the key out of the overlay, which is the key
  the code gives: the file's for a song's section, the notes' for a plain
  lesson. An overlay an older build saved with that "no key" in it is read
  the same way. An import has no code behind it, and `AUTO` is its notes'.
  **A song's name and description are its own** (`Course.name`, `.hint`), and
  its card shows them — the full song's card otherwise. Its **key is its
  sections'**: the trainer sets each section's staff by its own lesson, so
  setting it on the song sets it on every section, in one write to the store
  (`editLessons`), where it was a write a section.
  **Its tempo is not edited** (the user's answer, 25 Dec 2026). The card had
  a field, from when a song was lessons combined by hand, and it set all
  nineteen steps to one number over a song file that climbs from 80 to 198.
  Each step keeps its file's tempo, which is also what a pass is judged at;
  the bar still plays a run at any tempo, and a slower one says what it would
  have counted at. The field was the only way back from a tempo set with it,
  so one an older build saved is dropped where the edits are read
  (`editFor`, `stores/lessons.ts`), and none can be set on a section.
  **The key a lesson is read in**: the trainer's `KEY` chip override if one
  is set, else the key set in edit mode (`authoredKey`), else the one read off
  the notes. The chip stays a global reading preference; the edited key is a
  fact about the material, so it lives on the lesson.
  **Designed in handoff 14 (11l)**: fields are outline only (no fill, the
  hairline still required in light; the one filled field it drew, the head's
  song-name box, went with combining), BPM moves to the footer beside the
  key, and the key is **the trainer's `KEY` chip with its caret**, opening
  the same list — `KeyMenu`, one component for both, so they cannot offer
  different choices. A card's menu goes through a `Teleport` to the body and
  is placed in the viewport, opening upwards when there is no room below:
  the grid scrolls and would clip it.
- **An imported clip can be deleted, in edit mode, by a one-second hold**
  (handoff 16a, the user's yes of 23 Dec 2026). `DELETE` sits under the
  footer with its caption beside it; letting go early cancels, and there is
  no dialog — the hold is the confirmation. The amber fills the button left
  to right while it is held (their pick over the device menu's red). It is
  the hold handoff 14 drew for `SPLIT`, and that fill was the designer's
  suggested feedback there (its open question 2), not a drawn frame; Space
  or Enter held on the focused button is the same hold. **Only an import**
  (`isDeletable`, `engine/library.ts`): a built-in would come back from the
  code on the next launch, and keeping them all is what keeps the library
  from ever being empty, a screen nobody has drawn. No song loses a step to
  it: songs are built in, and made of built-in lessons. **Its run
  history (every `stepKey` of it) and its named chords go with it**: kept
  under an id nothing will use again, they would only be weight in the
  store. That was proposed (16a-p4) and not answered, and is built because
  the alternative keeps data nothing can reach. No undo; the hold is the
  confirmation. The lesson the player is on stays theirs; if it was the
  clip, the library's first lesson is. Where it stands on the card and its
  caption (`HOLD 1 S — RELEASING EARLY CANCELS`, cut with an ellipsis where a
  card cannot hold it whole) are ours: the frame's question 1 went
  unanswered, so it wants drawing.
- **LOOP is practice, and a region is played as a pattern of its own.**
  Pressing it plants an eight-bar region (`LOOP_BARS`) at the playhead — where
  you are when you press it is where it starts, which is why it needs no
  default position and is not persisted — and the mini strip is where it is
  then moved and resized. **It never ends**: `play` gives the transport
  `totalLoops: Infinity`, so `pos.finished` never comes true, so `finishRun` is
  never reached, so there is no summary, nothing written to history and no
  clearing a lesson by drilling its easy eight bars. That one value is the
  whole of "practice, not a run" — don't add a second gate for it.
  **The timing engine learns nothing about this.** `engine/loop-region.ts`
  flattens the region into a pattern rebased to beat 0 and hands it to an
  ordinary `Transport` and `Scorer`; nothing in either has to run backwards,
  and none of the scheduling, sweeping or pruning — all of which assume a
  playhead that only moves forward — is reconsidered. What that buys is paid
  for in translation: the strip still draws the **whole run**, so it keeps the
  lesson's own `loopBeats`/`totalLoops` (never the transport's, which would
  describe an eight-bar run repeating for ever), maps the playhead back with
  `runBeatOf`, and puts each rating on the run's own note through the
  `sources` list `regionTargets` returns beside its targets.
  **Toggling it, or letting go of a drag, restarts the run** while playing —
  count-in and all. Swapping the pattern under a running transport is exactly
  the surgery the derived-pattern approach avoids, and the count-in is fair
  warning that the music is about to jump. A drag commits once, on pointer-up;
  committing on every pixel would be unusable.
  **The two clamp rules differ on purpose.** Moving keeps the length and lets
  the position give way at the ends (`clampRegion`) — a length set by hand is a
  decision, a position out of room is only a limit. Resizing clamps the
  *dragged edge* to the run in the handler instead, because `clampRegion`'s
  rule would haul the far edge along behind it. Whole bars throughout.
  **The pattern a run is going round and the one the strip now selects are
  two things**, and the trainer keeps both: `selected` is what the next Start
  will play, `running` is the pattern the scorer was actually given, and
  `onLane` is the run's own while one is going or held and the selection
  otherwise. They part company whenever the region is dragged, or the button
  pressed, during a run or over a held frame. Everything that describes *the
  music under the playhead* — the score, the ribbon and its overrides, what
  is played back, where a rating lands on the strip — reads the lane's;
  reading the selection instead played the **new** region's guide and
  other-hand notes over the old region for as long as a drag lasted, and
  rewrote a held frame's figures from a pattern that was not the one frozen
  on it. Parked, the lane previews `selected`: with LOOP on that is the
  region from its first bar, where it used to show the lesson's opening bars
  under a strip pointing somewhere else.
  Loop mode drops on a lesson change: a region is placed in *this* run's bars
  and means nothing in another's. The ribbon and the chord overrides are
  region-aware — the ribbon describes the region, since that is the pattern
  under the playhead, and an override is still stored against the *lesson's*
  bar (`lessonBarOf`) so it survives being looked at through a region
  starting anywhere. **`barsOnLane` re-keys them to the lane's bars once, and
  whoever reads the result indexes it by the lane's own bar.** The ribbon
  mapped it a second time, so under a region that started anywhere but a
  pattern boundary a bar named by hand kept its dot and lost its name — the
  block went on showing the derived chord (seen in the app: `vi` with a dot
  before, `ii` with a dot after).
  **A note ends with the region**, as it ends with its pattern (the sustain
  entry below): one that starts in the region's last bar stops at the loop
  point, and is no longer a hold if that leaves it under the floor.
  **The region is edged in `palette.accent`**, which is `--led1`, the amber the
  home screen rings a chosen card with — and the LOOP button's on-state is the
  same amber rather than the bar's usual inverted chip, so the control and the
  thing it made read as one. That on-state needs `.seg-i.loop.on` to outrank
  `.seg-i.on`, which is declared later and would otherwise win on source order.
  The region's tint goes *under* the dots and the strip outside it is **not
  dimmed** — the dots are never veiled, this is a minimap and all of it has to
  read.
- **Stop holds the run's last frame; Start is what goes back to the top.**
  Three states, not two: running, **held**, and parked. Stopping part-way
  freezes the lane exactly where it was — played notes in their rating
  colours, upcoming ones ahead, the wrong-note dots, the ribbon's current bar —
  and the next Start returns to the beginning of the exercise with the
  count-in, which is what `play` already did. **The held frame is drawn
  against a stored clock**, captured with the position in `stop`: every note's
  place on screen is `(inst.time - f.now) / secPerBeat` beats from the
  playhead, so drawing it against the live clock lets it scroll on with no
  transport behind it — the same trap the dots fell into, `now` advancing
  whether the transport does or not. Read the position *before* `transport.stop()`;
  a stopped transport reports beat 0.
  **Nothing is held out of a count-in.** That runs before the exercise, so
  there is no place on the timeline to pause at, and a frozen countdown sits
  mid-ring still reading `ESC TO STOP` — an instruction for a run that is no
  longer going. `stop` refuses to hold one and the lane parks, which is what
  it was showing a moment earlier anyway.
  `stop` **does not clear `wrongMarks`** any more: they belong to the run and
  the run is being held rather than thrown away. What keeps them off a parked
  lane is still the gate in `drawFrame` — that is the mechanism and always was.
  The hold ends at `play`, at a lesson change, and at `park()`, which `goHome`
  calls so that re-opening a lesson shows what you are about to play rather
  than where you left off last sitting. A *finished* run does not hold: the
  summary covers the lane, and dismissing it should leave the lesson ready.
  Verified in the browser rather than by unit test — the check is that the
  canvas fingerprints identically across seconds while held, differs from the
  parked preview, and returns to the parked one after leaving.
  **A tempo change reaches the transport by one rule for the three states**
  (`retune`): running, the playhead stays put and the notes are retimed;
  parked, the transport is simply told, because the parked lane is drawn from
  its tempo — the slider used to change `bpm` and leave the transport behind,
  so the lead-in before the count-in (a fixed time, so a different number of
  beats at each tempo) was drawn at the old one and the lane twitched a few
  pixels on Start; held, the transport is left alone, because the frozen
  frame's notes carry the times they were playing at and Link's tempo used to
  stretch the picture under them. The next Start builds its transport from
  `bpm` in every case.
- **The wrong-note mark is a small dot, and it scrolls with the music.** Not a
  flash at the playhead: that would be gone before you could look at it and
  would say only *that* something was wrong, never *where*. Left in the
  timeline where it was struck, the played-out half of the lane becomes a
  record — three dots crowding one beat says you are rushing that beat — and it
  scrolls away like everything else, pruned off the renderer's own `behind`
  window. **A mark belongs to a run**, so the frame gates them on the same
  `pos` that chooses between live instances and the parked preview. Clearing
  them in each stop path instead is what shipped first, and `stop()` was
  missed: the dots stayed on the idle lane and went on scrolling, because
  `now` advances whether the transport does or not. Both it and a missed note are red, because both are results and the
  rating language has one red; **size is what separates them**, and `paintWrong`
  rings the dot in the bed colour so it still reads sitting on a missed note of
  the same red. All five draw paths have it (pads and piano in both
  orientations, sheet). A lane the view cannot show — an unused pad, a pitch
  outside the roll's range — gets **no mark and still scores**; drawing it at a
  clamped edge would name a note the player did not play. Sheet is never in
  that position, notation having a place for every pitch.
- **A note can have a length.** `NoteEvent.duration` is in beats; anything under `HOLD_MIN_BEATS` is an ornament and normalised to zero by `lessonTargets`. A held note is judged twice and independently: the onset rating is unchanged and alone decides the colour, and the sustain is measured from the note's *written* onset so a late strike is not charged twice. Overholding is not an error — the fraction clamps at 1, and a hold still open at the written end closes itself, which is also what stops a controller that never sends note-off from scoring every hold as dropped. Combo breaks on a dropped hold, survives a short one. Pads carry no duration on import (a drum has decayed before you could let go), though the renderers support pad holds if a lesson authors them.
  **A note ends with its pattern** (`endWithPattern`, applied in
  `lessonTargets` and at a region's end in `regionTargets`). A clip's last
  chord is often held past the clip's own last bar — played with a fermata, or
  simply let ring; the imported Ave Maria's runs nine beats from the top of a
  four-beat bar — and the pattern is all the run plays. Left longer than that
  the note asked for a hold nobody could give: letting go as the run ended
  read as `dropped` and broke the combo on the last note of a clean run, and
  each surface drew a different note (the staff has always cut it at the
  barline; the roll drew it running on over the next pass). One length now,
  for the scorer, the roll and the staff.
  **A note still down when the run ends was held** (`closeAllHolds`): it was
  measured to the moment the run stopped, which marks a hand that never let go
  as having let go early. With the rule above every hold has normally closed
  itself by then; what is left is a hold whose end was fixed before a tempo
  change brought the finish forward, `retime` leaving a sounding note alone.
- **Everything lives in the one transport bar**, which is also the macOS titlebar (left padding clears the traffic lights). It is 34px tall with every control 20px, and stays a single row with nothing hidden. No second toolbar row, no in-stage header.
- **The window floor is what keeps the bar intact**: `minWidth` in `tauri.conf.json` is **1050**, measured as the narrowest width where every control fits at natural size — **both bars**, taking the larger. The binding case is **piano in sheet** (1036px) — `KEY`, `NOTE | DEGREE`, the colour toggle and `ROLL | SHEET` at once; piano in roll needs 1014, pads 763, and the home bar only 596, so the longest *pads* title stopped being the constraint at handoff 11. **A plain browser understates the floor** — the device chip reads "NO DEVICE" at 91px rather than its 116px cap, and `linkAvailable` is false so the Link toggle is absent, so force the widest label when measuring (`scratchpad/floor13.mjs` does). Both now bite on the *home* bar only, which is 500px clear of the floor, so neither can decide it any more. The bar's 84px left inset is part of the budget too; the frames use 72, and the extra 12 is ours (72 left the ✕ almost touching the zoom button). Below the floor **nothing is pushed out** — handoff 11 §3.2's shrink order takes over: the spacers collapse, then the lesson title truncates (min 36px). The device name was the step between them (min 46px, keeping the LED and the caret) and still is, on the home bar, which never gets near the floor. It rose 16px when the `KEY` chip got the design's own `gap: 5px` / `0 7px` back (67.7 → 83.7px) — that spacing is the chip, so the width was paid rather than shaved — and then fell 123px when the device chip became home-only and another 103px when `GUIDE | CLICK` went, then rose 48px for `LOOP`. **`PAGE` then added 41px to every piano bar and the floor was not raised** — the design chose that (turn 12, frame 12c): measured with the built-in First Chords, piano in sheet or page wanted 1069.5px and piano in roll 1047.5. **Turn 13 gave the room back**: `ROLL | SHEET | PAGE` became the one `VIEW` chip, 51.6px where the segments were 130.6, and with First Chords piano in sheet or page now wants 990.2px and piano in roll 968.2 — under the floor with nothing shrunk. Under the natural width **the colour cells narrow from 20px to 14px first** (handoff 12 §4; `.seg.colours`, a shrink factor of 1000 and a 50px floor, so they take the whole shortfall until they reach it), and only then the title truncates. A title longer than its room makes the same shortfall at any width — every built-in song step's does (`El Día de Mi Suerte practice · Cm right hand without octaves` is 321px, and that bar is 1252px at natural size; at 1050 the cells are 14px and the title 137px of its 321) — so beside one the cells are 14px on most windows; the sample in each still reads whole. With the imported El Día de Mi Suerte's title the bar is 1032.5px at natural size and nothing gives way at 1050; before the chip it was 1111.6, with the cells at 14px and the title 58px of its 101. **The `KEY` chip holds its width** (`flex: none` on its wrapper): it was the one control that gave way to a crowded bar instead of the title, squeezing its read-out — the built-in songs' long step titles found it, and turn 12 found it again under `PAGE`. If the bar ever needs more room still, the floor itself is the next decision, and it is the user's. The bar's own symptom is silent, so the check is `bar.scrollWidth <= bar.clientWidth`; jsdom has no layout, so that is a browser measurement and not a unit test.
- The bar carries **`data-tauri-drag-region="deep"`**, not the bare attribute. Tauri's shim walks up from the clicked node and stops at the first interactive element, so controls opt out of dragging by themselves; the bare form only catches direct hits on the header, which at this density is gaps and nothing else. Anything non-interactive that hangs off the bar — the dropdowns — needs `="false"` so a click on its own chrome doesn't drag the window. `-webkit-app-region` is Electron-only and does nothing here.
- Dragging also needs **`core:window:allow-start-dragging`** in `src-tauri/capabilities/default.json`. `core:default` does *not* include it, and the shim swallows the rejection, so the failure is silent and looks like a CSS problem: the window still moves on the click that focuses it (AppKit handles that one) and double-click-zoom still works (`internal-toggle-maximize` *is* in the default set). Don't drop that grant.
- Keep `-webkit-user-select: none` alongside the unprefixed rule. WKWebView only honours the plain property from Safari 17, and a live text selection beats the drag on the same mousedown.
- **The name macOS shows in dev is the binary's filename, not `productName`.**
  `tauri dev` runs the cargo output directly — there is no `.app` — so the Dock
  hover and cmd-tab read the executable, which was `rhythm-trainer` long after
  everything else had been renamed. Fixed with a `[[bin]] name = "Melodable"`
  target in `src-tauri/Cargo.toml`, which is what Tauri's own docs point at;
  `mainBinaryName` is applied at bundle time and so never reaches dev. The
  crate stays lowercase `melodable`. A *bundled* build takes its name from
  `productName` and was always right — if a built app still shows the old one,
  that is the LaunchServices cache, not the bundle.
- **App icons**: `npm run icons` renders the PNGs full-bleed for Windows/Linux and builds `icon.icns` inset to Apple's grid (824 of 1024). macOS needs that inset or the icon renders visibly larger than every other app in the Dock; the other platforms don't. In `tauri dev` on macOS there is no `.app`, so the Dock icon comes from the icns embedded into the binary by `generate_context!` — `src-tauri/build.rs` carries a `rerun-if-changed=icons` because tauri-build doesn't emit one, and without it an icon change never recompiles and the old artwork stays baked in. **`icon.ico` is not written by the script**: it is rebuilt from the same master with `tauri icon` into a scratch folder (the script's header has the command), taking that one file. **Never run `tauri icon` over `src-tauri/icons`** — its icns is full-bleed. The set it once left there (`Square*Logo.png`, `StoreLogo.png`, `icon.png`) and the root `app-icon.png` were the M0 pad-grid artwork, read by nothing (Tauri's own docs call the Store logos unused, and `icon.png` is only a fallback for a config that lists no PNG), and the README still told you to regenerate from them; they are gone.
- **The run-history chart fills its axis at any count.** `stepFor` divides the
  number of attempts, not `MAX_ATTEMPTS`: six runs span the same width as
  twenty-eight, oldest at the left and this run hard right. It used to divide
  the capacity so the spacing never changed and dots marched rightwards, which
  left a short history huddled in the left fifth of an empty chart. The trade
  is that the chart rescales as history accumulates — a dot moves when the next
  run lands — and that is accepted, not overlooked. It also retires the
  label-collision rule: `THIS RUN` is now always hard right, so the centred
  attempt count can never be pushed aside.
- **Weakest lanes are back, on the history chart's own axis** — the user
  missed them after handoff 09 took them out, chose "beside the chart" from
  three layouts, and handoff 14 (11i) then drew that as **one figure**: a
  620×166 SVG whose left 372 units are the run history and whose right are up
  to `WEAKEST_LANES` (**5** since handoff 15, was 3) bars, 24 wide on a 40
  pitch, on the same `y = 132 − 1.1v` scale, with a
  dashed line carrying this run's score from its dot across them — a bar
  under the line fell short of the run. Lowest first, each in the lane's own
  dimmed hue (`hueOf` at its place in `hueOrder`, so it reads as that lane),
  its value above, its name and which way it leant below — `EARLY`/`LATE` in
  the rating's colour, `—` when neither. A lane reading 100 is left out,
  judged on the number shown like `passes`; a clean run has none, and then
  the divider, lanes, dashed line and key go and the plot runs the **whole
  width, exactly as before**. `laneBars` and `PLOT_END` in
  `components/run-history.ts` are the geometry, pinned in the tests. Fewer
  lanes keep the pitch and leave the empty slots on the right; the bars are
  never stretched. **Draw order is bars → dashed line → words**, and each
  value is outlined in the sheet's surface (`--gutter`, `paint-order:
  stroke`): the line has to cross every bar to show which beat the run, and a
  value just under the run's score would otherwise be struck through. A long
  pad name (`CLOSED HAT` is half again the 40 pitch at 9px) is set smaller,
  names kept 4 units apart, rather than colliding — the frames' lessons are
  piano, so that case was ours.
  **The figures are the whole run's.** `Scorer.laneStats` is counted as notes
  resolve (`countLane`, beside `counts`, in `hit` and `sweepMisses`). The
  first version read the surviving instances at the end, and `pruneBefore`
  had dropped every earlier repeat — it described the last few repeats, not
  the run; `tests/scoring.test.ts` pins the pruned case. Wrong notes are in no
  lane's figure, for the reason they are outside `tally`.
  **Nothing shrinks any more.** The first build squeezed the chart to about
  336px beside a panel of lanes and its type shrank with it; the figure is
  now exactly the sheet's content width — **the sheet is 668px border-box**,
  the design's 620 being a content-box figure — so every label is drawn at
  the size written. Only the plot's end moves (372 or 614).
- **The chart's scores are on hover, and BEST is always drawn.** Hovering a
  run names its score below the dot. The pointer answers to a **strip per
  run** (`hitStrips`), halfway to each neighbour and the height of the plot —
  not the 12px circles it had, which overlapped once dots were closer than 24
  units (28 runs puts them 22 apart) and, the later one winning, named the
  neighbour of the run pointed at; the user saw it. The **BEST badge is
  permanent** — the user's call, after it had been hover-only for a while on
  the argument that the header's `NEW BEST` already said it: a flag you have
  to find by pointing at the right dot is one nobody sees. It sits on the
  highest attempt wherever it is (earliest on a tie), not only on this run,
  in handoff 14's own box and place — 42×14, up and to the left of the dot,
  `(x − 44, y − 20)`, mirrored to the right for a dot too near the left edge —
  and not on a lone first run, which is trivially its own best.
- **The score chip never wears the badge's colour.** `badgeAt` and `tipAt`
  place them; the chip is the larger of the two on purpose (it was enlarged to
  be read at the cursor; the badge is the design's, read at rest). Green is
  `--rate-perfect`, a *rating*, so a 62% run wearing it would read as a
  judgement of that run — the score chip takes `--bar` with the standard
  hairline instead. It stands `gap` off the dot rather than tucked against
  it, because the **mouse cursor hangs down and to the right of what it is
  over** and a chip any closer sits under the arrow pointing at it — which is
  also why the badge is up and to the left, where the arrow never is; that
  clearance is ~21 viewBox units, measured against a 19px arrow, and since
  handoff 14 the figure is drawn 1:1 so a unit is a pixel;
  `tests/run-history.test.ts` pins it. Under about 18% there is no room below
  without covering the footer labels (inside the figure now), so the chip
  **flips above**, centred higher than the badge reaches, so the two never
  meet — the test walks every score. Clamping to the floor instead would lay
  the chip across the dot it names. With lanes shown, both stop short of the
  divider (`chipRight`).
- **Handoff 14 is built: the summary (11i), edit mode (11l) and the section
  picker (11m)** — the picker since replaced by turn 14's steps screen, and a
  song step's summary moved into the results column beside it. It changed
  those three screens and nothing else. Two things
  in it went further than its table says, both on purpose: the summary's
  **score row and legend now match the frame** — `PREV` (the previous best)
  rather than `BEST`, a `%` after the score, labels stacked over their
  numbers, a sentence-case legend — which the build had never matched since
  handoff 10 drew it, though the handoff calls it unchanged; and **`NEW BEST`
  is `--flag-best`**, the indigo from the fourteen hues, neither a rating nor
  a song flag. Its new chrome values live in `styles.css` as `--scrim`,
  `--bed`, `--on-led1`, `--mark` (a complete section's mark, light grey in
  dark because a 2px line in the on-chip vanishes there; `--mark-ink`, the
  ink on it, went with the stepper that was its one reader),
  `--todo`, `--chart-line`/`--chart-grid`, `--flag-best` and `--field-fill`.
  **DOM-only, like `--led*`, and not mirrored in `theme.ts`** — no canvas
  draws any of them, **except `--scrim`**, which the page view lays over a
  page under the count-in and so carries as `palette.scrim` (with `--elapsed`
  as `palette.desk`, the desk under the pages). Open with the designer: `--led1` and `EARLY` are the same
  hex in dark (their question 1). Their permanent BEST badge was left out at
  first and is now built, on the user's word, on the best run rather than
  only this one.
- **Handoff 15: a piano part is learned right hand, left hand, then both.**
  Each part of a piano song becomes three steps; pads parts, a piano part
  with notes in only one hand, and the full song are both hands alone
  (`stepHandsFor`). **A part is complete when its both-hands step passes** —
  R and L are practice, and passing both completes it even if they were
  never played. Counting stays per part (the column's `PASSED 2 / 5`). Nothing
  is locked. The suggestion is the first incomplete part at its first step
  not yet passed (`handToPlay`), so a part already complete is never
  suggested for its hands.
  **Since combining went (23 Dec 2026), only a song-file section that states
  no hand is learned this way** — and every section of both songs that ship
  states one, so neither uses the three steps. They are kept because the
  song-file format offers them (a section's `hand` is optional), not because
  a song in the app needs them today. (Handoff 15's two-pane picker is gone;
  the steps column's three cards a part replaced it.)
  **Progress per step lives under `stepKey`**: the lesson id for both hands,
  `id#R` / `id#L` for one. Both-hands keeps the bare id because that is what
  every part score was saved under before, so old progress *is* the BOTH
  best with no migration. **Run history is per step too** (the same key):
  a right hand alone and both hands together are different exercises.
  **Which hand plays which note** (`engine/hands.ts`): a clip that kept its
  hands on two tracks or two channels says so, and the importer writes
  `NoteEvent.hand` (`statedHands`, by mean pitch — exactly two parts, or it
  says nothing). Otherwise the hands are **read off the music**
  (`inferHands`, its own entry below). The handoff says middle C; no line
  across the page is right for music whose hands move, and reading the hands
  means a one-hand step is exactly that hand's staff.
  **The trainer during a one-hand step** was undrawn; the user chose the
  designer's suggestion: **the other hand is played back by the app and
  drawn greyed, never graded.** Its notes stay in `targets`, marked
  `accompaniment`, so the lane, staff, key, hues and range are exactly the
  both-hands ones. The scorer never hits, misses or counts them; striking
  one near its time is `along` — no charge, **no dot** (it is not a mistake);
  far from any note it is wrong as ever. `noteInk` greys it
  (`palette.otherHand`) in every colour mode, the overview strip too.
  **That grey is fainter than any note still to be played** — the user's
  answer to the question the first build left open. It wore `txt3`, the
  quietest ink there was, and that is not quiet beside a *dimmed hue*:
  against the lane bed `txt3` is 3.27:1 in dark where the dimmed hues run 1.5
  to 2.3, so the hand nobody was playing was the loudest thing on the lane,
  and one of the fourteen hues is a neutral grey (`stone`) it could not be
  told from. `otherHand` is `txt3` carried 0.6 of the way to the bed
  (`OTHER_HAND_FADE`, derived like the dimmed hues and canvas-only): half
  way, by contrast, between the bed and the dimmed stone, about 1.5:1 from
  each in both themes and under every dimmed hue. `tests/theme.test.ts` pins
  both ends. On the sheet the whole of that hand takes it — stems, beams,
  ties, accidentals, **its rests** (`ScoreRest.accompaniment`; faint notes
  with black rests among them read as two parts) and its digits in the
  degree row — and none of its notes is ringed at the playhead, the ring
  being a cue to strike. The roll's letters fade with their notes, on
  purpose. **Playback is in the guide's
  own voice** (`playNote` at 0.4 for 0.9s, the guide bus) so a one-hand step
  with nobody playing sounds exactly like the both-hands lesson with the
  guide up — the user heard the first version (louder, cut to written
  length, notes bus) as a different instrument. With the guide fader at zero
  it moves to the notes bus, since the other hand plays regardless; a
  one-hand *stop* cancels that bus as well, and a run that ends on its own
  does not, so its last chord rings out. **The voice's envelope
  is `noteEnvelope`**, which keeps peak, settle and silence in order for any
  length: its settle point was a fixed 0.16s, and a note shorter than that
  (a quaver at 200 BPM is 0.15s) fell silent and swelled back — Web Audio
  plays automation in time order. That blip on every short note is what the
  user heard as the audio "sounding odd". `schedulePlayback` also stops at
  the run's last pass; the lookahead used to queue a second past the end.
  With the guide fader up, a one-hand step plays **both** hands from the app
  — the guide is your hand, the accompaniment the other — which is the guide
  doing its job, not a duplicate. The bar's title names the hand.
  The selected hand lives in the lessons store beside the current lesson
  (`selectId(id, hand)`); every other way of choosing a lesson resets it.
  **The summary after a one-hand run** says `PART C · LEFT HAND · RUN
  COMPLETE`, flags `LEFT HAND PASSED` (only a both-hands pass says `PART C
  COMPLETE`), and **NEXT goes to the next step** — R → L → BOTH, then the
  next part at its first open step — both confirmed by the user.
  **In the steps column a piano part is three cards** (turn 14, 14h, which
  replaced handoff 15's two-pane picker): `Part C · right hand`, `· left
  hand`, `· both hands`, each saying what that hand plays (`describeStep`:
  chords or single notes, how many, lowest to highest), and a gap before
  each part. A part with one hand gets no hand steps (an empty step would
  pass itself).
- **A song file is a practice plan, and the songs that ship are written in
  one** (`engine/song-file.ts`, `src/data/songs/`; the user's spec of 19 Dec
  2026, "progressive piano practice"). One MIDI, byte for byte as base64 in a
  `.json`, and its sections: bars, a hand (`R`, `L` or `BOTH`), `octaves:
  false`, a tempo, repeats, a hint. Read at launch, it becomes a lesson per
  section and a `Course` over them — what edit mode used to make when lessons
  were combined — so history, progress, the steps screen, the summary and
  edit mode all work on it unchanged and nothing downstream learns where it
  came from.
  A file also says two things a combined song never could.
  **`Course.names`**: a step is called "Cm left hand", not `PART A` —
  `Step.label` in a chip's capitals, `Step.title` as written; a file naming
  its steps by their places reads as unnamed (`SongState.named`), so a step
  is only ever called something new when it is. **`Lesson.hand`**: an
  exercise for one hand is that one step (`stepHandsFor`) with no both-hands
  step after it, wherever it stands — passing it completes the part
  (`partJustPassed` is the part's *last* step passing, which for a part
  learned hand by hand is `BOTH`). The other hand is played back greyed, as
  in any one-hand step: the spec's "left hand" is the left hand against the
  song, not in silence.
  **Every section is a reading of the one MIDI**, never a copy edited by hand
  (the spec: "exercises as transformations of the source MIDI", "preserve the
  original MIDI unmodified"). Bars are the file's own numbers, counted from
  its first tick, lead-in included (`MidiAnalysis.leadBars`): what Ableton
  shows for the file, not what the app shows after dropping its empty bars.
  Which bar a note is in is read on the file's own grid, so a played downbeat
  a hair early is in the bar it was aimed at. Hands are read over the whole
  file and never over the stretch, and every section is set in one key — the
  file's `key`, else the whole MIDI's: read off one bar, a C minor montuno's
  G bar has no flats at all. `octaves: false` leaves out, in the hand or hands
  played, any note struck with the same pitch class lower in the same hand;
  the lower note stays, being the hand's shape without its fifth finger.
  **Every section is put on the grid its whole file is read on**
  (`Lesson.grid`, taken by `lessonTargets` before it looks for one), as hands
  and key are: a played file's eight-bar Section C, read alone, sat nearer a
  crotchet grid than a quaver one, and 21 of its 89 notes moved onto the beat.
  **The songs are built in, and there is no song-file import** — the user's
  decision of 20 Dec 2026: song material may go in the repository, which
  stays public (asked, they chose to keep it so); only the recording stays
  off. An import for song files was built on 19 Dec, while the songs had to
  stay off GitHub, and taken out the next day as unused. To add a song, add
  its file to `src/data/songs/` and a line to that folder's index.
  **A built-in song is kept like a built-in lesson**: its lessons and its
  song come from the code on every launch and are never written to the
  store. A name or description given to one in edit mode is kept apart
  (`builtinSongEdits`, laid over it by `applySongEdit`); its sections' key
  goes through `builtinEdits` like any built-in lesson's, and their tempo is
  the file's.
  **A step's id is its name, not its place** (`builtin-<file>-<section>`):
  history and passes are kept by lesson id, so a plan that is reordered or
  added to keeps each step's record with it, and two sections of one song
  may not share a name (`tests/songs.test.ts` holds them to it, and pins
  what each step of El Día de Mi Suerte plays). Reading the two songs costs
  about 20ms each at launch in Chromium. **The licence is the code's, not the
  songs'**: they are transcriptions of recordings, there for the user's own
  practice.
  **Not designed, and wants drawing**: `RUN AGAIN` does not repeat a
  step's own name, which the header already says twice. **Not built**: assigning a
  hand to a note by hand, which the spec asks for when a MIDI does not say —
  the hands are read (`inferHands`), and a song file cannot yet overrule one.
- **Sheet is a third trainer mode, not a third instrument** (handoff 10 §1).
  `SHEET` in place of `ROLL` (the `VIEW` menu's, since turn 13) swaps the
  renderer under the same transport and scorer —
  invariant 4 still holds, and `SheetStaff` is a renderer plus a pitch→staff
  mapping like the other two. It is **horizontal only** (notation has no
  vertical form, so the direction pair is not drawn there: the colour
  toggle has its slot) and **piano
  only**: a treble staff read by pitch with a keyboard under it says nothing
  about a drum pad, and no percussion staff was ever drawn. Six of the seven
  built-ins are pads, so for most of the library the `VIEW` chip is simply
  absent — `sheetAvailable` is the gate.
- **The views are one `VIEW` chip and its menu** (turn 13 of the design
  canvas, frame 13a; built on the user's "yes, page first" of 23 Dec 2026).
  Where `ROLL | SHEET | PAGE` stood, a chip in the `KEY` chip's look opens a
  menu of two groups under a hairline: `VIEW` (`ROLL` notes fall, `SHEET`
  staff scrolls, `PAGE` pages turn) and `SPACING` (`BY TIME` even beats, `AS
  PRINTED` like paper). Spacing is a way to set notation, not a fourth view,
  which is why it is a group and not a segment. **The chip reads `VIEW` and
  nothing else — the user's word** (the frame drew `VIEW PAGE`): the stage
  already says which view is up. It is 51.6px where the segments were 130.6,
  and that is the room the floor entry says it gave back. Piano only, on
  `sheetAvailable` like the pair it replaced. In `ROLL` both spacing rows are
  greyed, a roll being time with nothing to print, as the frame draws it; in
  `SHEET` only `AS PRINTED` is, its hint reading `page only` — **ours, not
  drawn**: the sheet is spaced by time until it can be printed too, which the
  user put after trying the page. Spacing is **kept per view** (13q question
  4): `settings.pageSpacing`, `time` by default; a sheet's joins it when there
  is a choice to keep. The rows are `menuitemradio` with `aria-checked`, a
  pick closes the menu, and a click outside closes it like the bar's others.
- **`PAGE` is the same notation laid out as printed pages** (turn 12 of the
  design canvas, frames 12a–12e, approved by the user before it was built).
  `PAGE` in the `VIEW` menu, piano only on the same gate: the whole run written
  out as A4 pages, two side by side like a part on a stand, the playhead
  running along each line and dropping to the next, and the pages turning by
  themselves — the user's "bird's-eye view" of a song, beside the scrolling
  staff rather than instead of it. **A fourth renderer under the same
  transport and scorer** (`views/sheet/PageView.ts`), and **it engraves with
  `SheetStaff` itself** (`paintPageLine`, `pageHeader`, `pageLeads`,
  `barReach`, `pagePitchY`, `paintPageRings`): a page and the scrolling staff
  cannot write a bar two ways, because there is one engraver. Pulling those
  out of `draw()` moved code and nothing else — the scrolling sheet was drawn
  over 32 frames (both themes, both label modes, four positions, scale 1 and
  2) by the old renderer and the new one and the frames were identical to the
  byte. The layout is pure, in `engine/page-layout.ts`, and
  `tests/page-layout.test.ts` pins it.
  **A page is the lesson's own pattern over the run's own passes** (`PageFrame`
  on the frame), never a loop region's: the region is played as a pattern of
  its own, but on a page it is a tinted stretch of the music it belongs to. A
  note is inked from the run's ratings map — the overview strip's own — and
  not from a live instance, because a page shows notes the transport pruned
  long ago and notes it has not spawned yet. **A line is given the notes
  written on it, not the notes struck on it** (`notesWritten`,
  `engine/score.ts`): a long note is a head in every bar it sounds through,
  and each is inked from the one it was struck as. Lines took what was struck
  within a bar of them, so a chord held for three bars into the next line left
  that line's first bar blank, with not even a rest in it (seen drawn; of the
  53 piano pieces there are, 18 heads of the imported Song of Storms and one
  of zd64-03; the built-in songs hold nothing that long). **And it draws
  its own bars only**: the bars either side lend it their ties, which run in
  from the clefs and off the end (`music`'s `line`). They were drawn whole
  and clipped, as the scrolling staff's are, and the last note of the line
  above left the edge of its head beside the signature: 20 of the 53 pieces,
  about a hundred heads in each complete performance of El Día, on the page
  and in a step written out alike.
  **The layout is fixed per lesson, like a PDF**: four bars a line, fewer only
  where four bars of this music at its natural spacing cannot fit — and that
  spacing is the scrolling sheet's own (`Score.gap`, a quick note passing
  through counted at its 1.2 spaces), so the two views agree on what crowds a
  bar: the practice El Día's steps with passing sixteenths get three bars a
  line, where they got two before `Score.gap` and the rest get four; each full
  line justified to the page's width, the last one ragged at the full lines'
  own spacing; lines packed onto pages with 34 to 102 units between them;
  the title over page 1, a running header and a page number on every page.
  **Notes are spaced by time, not by the engraver's rules** (`BY TIME`, the
  default; `AS PRINTED` is the next entry), as on the
  scrolling staff: the playhead is the grading line, so a beat is one width
  along a line and the playhead runs along it at a steady speed. Two pages
  are fitted to the window's height (a staff space of 6.5px at 1440x900, 4.2
  at the 1050x620 floor).
  **A page turns one line after you arrive on its neighbour** (`spreadPages`):
  `[1|2] → [3|2] → [3|4]`. Pages keep their side as in a book, so only one
  side ever changes, the page just finished stays in view while the first
  line of the next is played, and the one after is there before it is
  needed. The new page crossfades in over 250ms, at once with reduced motion.
  **While looping the pages do not turn** (`loopSpread`): a region on one
  page, or on two side by side, holds them; a longer one turns as a run does.
  Only the time round being played is coloured, as on the staff. **The
  count-in is drawn over the other page under `palette.scrim`**, so the line
  you start on stays in sight. There is **no keyboard**: the desk takes the
  stage, as a stand has nothing under it.
  What a page leaves out, on purpose: the beat hairlines (time on a page is
  the playhead's alone), the chord ribbon and the degree row. **`DEGREE` is
  disabled in `PAGE`** and the pair shows `NOTE`, the setting being kept for
  the other views: degrees on a page are drawn (frame 12f — digits stacked
  per beat under each line, chords only where they change) and are not built
  until the user agrees to that frame. **The wrong-note dots are drawn at
  screen size**, and the playhead is 2 screen pixels wide: a page is drawn at
  between a third and a quarter of the scrolling staff's size, and a dot
  scaled with it would be gone. The ring under the notes being played is the
  staff's own, at the page's size, because it belongs to a notehead, and comes
  as early as the staff's, a quarter of a beat before the note: **every line
  on the page is asked for it, not only the playhead's** (`paintPageRings`).
  Asked of the playhead's own line and pass, the first note of each line, of
  each repeat and of the run had no ring until it was already due, and a loop
  region rang the note after its end. A strike the run takes just before its
  first beat (`inRun`) keeps its dot there too, where a page used to drop it.
  **Each line is engraved once, into a plate** (a canvas at the screen's own
  scale), and again only when one of its notes changes colour; one line of
  the next page is engraved in any frame that engraved nothing else, so a
  turn finds its page ready. Frames ran 16.7ms at the median and 16.8 at
  worst across a turn (browser, El Día at 200 BPM).
  **Undrawn, decided here**: a lesson on one page stands on the left like any
  page 1, the right side of the desk empty. Not yet seen on the user's Mac.
- **A page can be set as printed** (`AS PRINTED`, turn 13, frames 13b–13d):
  each note given the room an engraver gives it instead of its beat's width,
  because that is what the user's printed parts look like. The rule is
  `printedRoom`: two staff spaces for a note at the lesson's pace (`Score.gap`,
  the length the scrolling sheet gives two spaces) and **one more each time
  the length doubles**, so among quavers a crotchet gets one and a half times
  a quaver's room and a minim twice, where time gives them two and four
  times; never under 0.6 of a space. **And never less than the ink**: a
  column's ink to its right, the next one's head or accidental, and 0.35 of
  a space between, so a dot, a flag, an accidental or a head stepped aside
  always has its room. **A tie is ink as well** (`PrintColumn.tie`,
  `PRINT_TIE_AIR`): two neighbouring columns a tie joins keep 0.85 of a space
  between where the tie leaves the one (its head's far edge, or its dots':
  the engraver measures where every tie starts, in `pageColumns`, and
  `neighbourTies` says which of them join two neighbours, where a test can
  see the rule) and the head it is held on to —
  the air the scrolling sheet's closest two notes leave one, so a tie on a
  tight printed line is the tie that sheet draws. No stretch closes it, as
  none closes ink. Without it the two heads closed to 0.35 of a space and
  the tie was **left out**: a note held on read as a note struck again. The
  reader set to break the step's close-up found it, on the step written out
  (the performance El Día's Section C lost two of its five ties in a 1100px
  pane, a window about 1450 wide, on a line that was not closed up; the
  complete song three of 59 at 46 of 123 widths); a page is wider and lost
  none, but drew ties down to a third of a space, and the rule is the
  page's too. So **the run's printed pages moved where a tied pair stood
  closer than that** (the performance song's Section C and its Intro,
  drawn before and after: the same lines, the tied pairs a few units
  further apart; every by-time screen and every page with no such pair is
  identical). A tie that passes over a column on its way, or crosses a
  barline, has all the room it needs and asks for none. **Checked by
  another reader set to break it**: 215,439 ties, on every piano step of
  both songs at 123 pane widths and on the run's pages, none missing and
  none over a head, a dot or an accidental; the engraver's answer against
  the score's on 1,511 written and random scores besides (a tie over a
  column, across a barline, from a dotted chord, from a head across the
  stem, in two voices, on both staves); 43 of the run's 736 printed lines
  moved, every one holding a tied pair, by 0.8 to 3.2 units, and no line
  that fitted its page runs past it. **Not counted, and
  it shows**: a ledger line is wider than its head, so on a tight printed
  line the ledgers of two neighbours can run together into one. A barline keeps the scrolling staff's clearances from
  the note after it (`leadOf`'s), and stands 0.6 of the bar's last note's
  room after that note, at least 0.45 of a space clear of its ink; a bar with nothing but its whole
  rest is at least five spaces. A bar with nothing on its first beat still
  has a place for it, where a plain head would stand, so the playhead has
  somewhere to be on every downbeat. Each full line is then **justified** by
  scaling the rooms and never the ink (`printedStretch`), and a short last
  line takes the full lines' median stretch, as by time it takes their
  spacing. The layout is pure, in `engine/page-layout.ts`; what only the
  engraver can say comes from `SheetStaff` — how far each column's ink
  reaches (`pageColumns`, through the `chordInk` that `barEdges` now shares,
  and `flagReach` for a lone note's flag, kept out of `barEdges` so the
  scrolling staff is unchanged) and the barline's clearances (`pageBarline`).
  **The lines and pages are the ones spacing by time sets** (13q question
  5): `setPrintedLines` is handed `setLines`'s answer and only moves the
  notes along each line, so switching never moves a bar to another line or
  page. A note at the pace gets two spaces either way and a longer one fewer
  printed, so a line that holds its bars by time holds them printed. A lesson
  shorter than one line keeps the width time gave it.
  **The playhead keeps pace with the notes** (13d row 3, the user's "option
  3"): `printedX` is a monotone cubic through every column, every bar's first
  beat and the closing barline (Fritsch and Carlson's, with Fritsch and
  Butland's weighted tangents), so it stands **exactly on each note as it is
  due**, slows over a long note and hurries through short ones, never stops
  or runs back between two notes, and changes speed without a jolt. It waits
  on a line's first note until it is due and rests on the closing barline
  once the line is done (`printedPlayheadX`). The rejected rows of 13d are
  why: a steady playhead drifts off the notes it is grading, and one that
  jumps from note to note jitters. **Grading is untouched** — the time a
  note is due is the same number; only where a moment is drawn moved. A
  wrong-note dot stands where the playhead was when it was struck, so on a
  printed line a dot's distance from its note no longer means the same time
  everywhere. The loop region is tinted barline to barline either way.
  **The by-time page and the scrolling staff were drawn against `main` and
  are pixel-identical**: parked, at 1440×900 in light at scale 1 and dark at
  scale 2, and at the 1050×620 floor, every frame identical but for ten
  pixels of the DOM keyboard's label row at the floor, off by 2 levels at
  most and in no canvas. **The two spacings are the user's two options, in
  their words** (24 Dec 2026): "like printed, where the playhead adjusts
  dynamically" is `AS PRINTED`, and "we adjust each figure to a position
  where the playhead can move along evenly without moving fast and slow" is
  `BY TIME`. Measured in the app along one line of El Día's Section C at 100
  BPM: by time the playhead covers the same distance every eighth of a beat,
  to the half pixel it is snapped to; as printed it runs between 0.74 and
  1.64 times its average speed over half a beat. **A step written out beside
  a song's steps follows the same setting** (the learn view's entry).
  **Not built**: the sheet as printed (13e), which
  the user put after trying the page; its recommendation (13e row 2) is that
  the paper scrolls steadily and the playhead sways to meet each note.
- **The staff is drawn from a score, and the score is written once**
  (`buildScore`, `engine/score.ts`). This is the root cause behind every round
  of "the sheet does not match the PDF": for as long as the sheet existed it
  had **no model of the music**. Each frame it took the notes on screen and
  re-derived, piece by piece, how each might be written — a figure per onset
  (one, for both hands), rests from the gaps, beams from the figures,
  accidentals from the bar so far — and every piece had its own shortcut. A
  note held over a barline was one figure that does not fit its bar; a note
  held under moving ones lent its length to all of them; the two hands shared
  a rhythm; and what was drawn could change with what happened to be on
  screen. A fix to one piece could not reach the others, which is why none of
  them held.
  Now the pattern on the lane is written out in the engine, as data, the way
  an engraver would write it: per staff, chords with their figure and stem
  direction, each head with its accidental (and the column it stands in), its
  side of the stem, its dot's space and its tie onwards; beams with their
  strokes and stubs; rests with their seat. **`SheetStaff` only draws it** —
  it decides pixels and ink, never what is written. A head knows which note
  of the pattern it stands for (`ScoreHead.note`), an instance knows the same
  (`NoteInstance.index`), and that pair is the whole link between the page
  and the run: the renderer lays the score over each pass on screen and inks
  every head from its instance, through `noteInk` as before.
  **If the staff is wrong, fix what the score says** — `tests/score.test.ts`
  is written to be read like a page of music for that reason — and do not
  teach the renderer another exception. The reference is the user's printed
  Lavoe transcription: its parts A to D come out bar for bar in rhythm,
  beams, rests, dots, ties, stems and accidentals. Their MIDI and PDF are
  not in the repo (it is public and they are someone's transcription), so
  the tests carry bars of it written out by hand.
- **A staff holds one voice, and a second only where the music overlaps**
  (`assignVoices`). Most of a piano part is one thing at a time per hand, and
  writing that as two voices — a bass note in one, the chord after it in the
  other, each trailing rests — is correct and unreadable. Notes struck
  together with one length are a chord and share a stem. A second voice opens
  only where something is held while other notes move against it, and then
  the higher takes stems up and the lower stems down, which is the whole of
  how a reader tells them apart. **Running into the next note by less than
  half your own length is legato, not a second voice**: the note is written
  at the length it was meant (`TRIM`). Two voices is all a staff gets — a
  third length struck with two others takes the nearer one's (`MERGE`), and
  only when both voices are truly busy is a note cut short to let the next
  one in (`CUT`). The prices are an order, each well clear of the one below,
  so the order is the rule and no number is tuned to a file.
  **A chord let go unevenly is still one chord** (`levelChords`). Fingers do
  not leave the keys together, and a clip that was *played* says when each one
  did: the performance of El Día had 102 chords drawn as two voices, a
  crotchet with its stem up and a quaver with its stem down and rests under
  both, every one of them a plain chord in the practice version of the same
  bars. In a played clip, notes struck together take the longest one's length,
  unless something is struck against it while it sounds, or a note was let go
  in the first half of it, which is short on purpose. **Whether a clip was
  played is read off its grid** (`wasPlayed`): any moment more than a
  fiftieth of a beat off it. That keeps a program's note-offs a tick early
  from counting, and it sorts the reference files and the two songs exactly
  as one would by ear. A written clip is taken at its word, two lengths and
  all. Only the page changes: what is held, and for how long, is still each
  note's own (`TargetNote.duration`), and a longer figure costs the player
  nothing, overholding being no error.
  In a bar with two voices, **a voice that sounds for under half the bar is a
  visitor**: its notes are written and its rests are not, as a piano score
  leaves them out. Otherwise each voice's rests sit two spaces off the middle
  line, up or down, further where they must clear the other voice's heads; a
  silence the two share is said once, in the usual place, and one they share
  only in part is two rests, each on its own side. Where the lower
  voice's heads would land on the upper's, its chord steps to the right
  (`shifted`) — except the same pitch with the same kind of head, which is
  one head with two stems and is drawn as exactly that — and the upper's dots
  go past the heads that stepped into their place (`dotsPast`).
  **A limit, tried and left**: which voice is the upper one is asked once a
  bar, by their mean pitch, so where an imported piece's two lines cross
  inside a bar the lower note's stem runs up through the upper's head (40
  pairs in the five imported pieces with two voices, none in the songs that
  ship). Asking at each beat instead uncrossed them and set as many stems and
  flags across the other voice's rests as it cured; it was drawn both ways,
  was no clearer, and was taken out.
- **Two hands, two staves; one hand, one staff** (`staffPlan`). A lesson
  played with both hands is written on a grand staff whatever its range, the
  right hand on the treble staff and the left on the bass, **each wherever it
  reaches** (`staffOf`). A lesson for one hand is one line of music and keeps
  one staff, in whichever clef asks for fewer ledger lines, the treble on a
  tie: a melody that dips under middle C keeps the treble staff and its
  ledgers, and a bass line or triads around F3 get a **lone bass staff**
  rather than a ladder under the treble one. **A hand that only visits does
  not open a staff**: one that plays in under an eighth of the clip's beats
  (`GUEST_SHARE`) and never further than two ledger lines from the other
  hand's staff is written there, as a second voice. The imported Ave Maria
  arpeggio is one hand for seventy-two bars and then holds a C under its last
  four, and a staff for that would be seventy-two bars of rests.
  This used to be decided by range — a bass staff once the notes passed two
  ledgers either side of the treble (`needsBassStaff`) — which is a property
  of the notes and not of how they are played: it drew the two I Follow Rivers
  clips, triads one hand holds between F3 and E4, as a chord torn across two
  staves. The staves are the lesson's answer and are passed in as
  `LaneFrame.staves`; a note never changes staff, nor a staff its clef, as the
  music scrolls. **A strike that hit nothing has no hand**, so on two staves
  it goes below `strayLine`, half way between where the two hands play.
  **A note is placed on its own staff, never on one ladder.** The staves of a
  grand staff are not diatonically continuous — E4 and A3 are four steps
  apart but five spaces apart on the page — so `CLEF_STEP_OFFSET` (12 for
  the bass clef, E4 over G2) rebases a note into its own staff's coordinates
  and *everything* under it works there unchanged: ledgers, the accidental,
  the stem's direction. The whole system is **centred as one**, so a second
  staff lifts the first rather than pushing the music off the bottom — unless
  the score itself would leave the field (the degree row's entry below).
  **The staves are five spaces apart** (`GRAND_GAP`). It was four, one staff
  height; the printed Lavoe transcription sets its staves 5.7 and 5.8 apart
  on the systems measured, and in the middle of every bar of a montuno the
  left hand reaches three spaces above its staff while the right hand's
  down-stems and their beam hang under the other. At four they met.
  **A stem belongs to one staff.** Two hands strike together constantly, so
  keying a column on the beat alone made those notes one chord: a single stem
  ran from the right hand's head down through the gap into the left hand's,
  and a beam joined them across it. The score writes each staff on its own —
  chords, beams, rests and accidentals all belong to one — and only the
  **degree row spans both**, because it names what is *struck* and not what
  is written where.
  Barlines and the playhead span the system; beat hairlines do too, which is
  why a grand staff can look "continuous" in a screenshot when the staves are
  in fact a clean `GRAND_GAP` apart. Measure before believing it.
  The bass signature is the treble's written a third lower
  (`bassSignatureMarks`), which keeps every accidental on the staff up to six
  either way; the seventh flat lands a space under the bottom line and is left
  there, no lesson having ever derived it.
- **A barline stands before its bar's first note; the hairline is what
  stands on the beat.** Both used to be drawn at the bar's first beat, so
  every barline ran straight through the note it introduces — the one thing
  on the staff no printed page does. They are different things. A hairline is
  **time**: on every beat, the first of the bar like any other, and the note
  struck there is drawn on it. A barline is **notation**, and stands clear of
  that note (`leadOf`). The distance is the page's, measured off the printed
  Lavoe transcription (a 23.5px staff space at 300dpi): `1.23` spaces before
  a plain notehead and `0.34` before an accidental's ink, which come to
  nearly the same place — the accidental fits in the room a plain note
  leaves.
  **This staff cannot do the other half of what the page does**, which is
  stretch the room before the line: a note is drawn where its beat is,
  because the playhead is the grading line. So where the music before the
  line leaves less room than that — quavers either side at the zoom's 34px —
  the line stands **half way between the two inks** (`barlineLead`). And
  where an accidental on the downbeat already meets the note before it, the
  line goes down the seam between them: the least bad place for a line that
  has to go somewhere, and the one spot where this still falls short of the
  page. Don't fix that spot by moving a note or changing the zoom; the user
  chose the existing spacing (`MIN_NOTE_GAP_PX`).
  Where the ink stands either side of each barline is worked out **once per
  score and zoom** (`barEdges`), never from what is on screen, so a line
  keeps its place from the moment it scrolls in to the moment it leaves. A
  flag and a tie do not hold the line off — a tie is meant to cross it — and
  the count-in's bars, having no music, take the distance a plain note would.
  **Where the run ends there is a final barline**, thin then thick in the
  page's proportions (`FINAL_BAR_W`, `FINAL_BAR_GAP`); a loop region never
  ends and has none. **Nothing is ruled after it**: there are no bars there,
  and the staff used to go on being barred past its own last line. The
  hairlines go on, being time. The chord ribbon's blocks stay on the beat:
  they are time, like the hairlines.
- **The hands are read off the music, not divided by a line** (`inferHands`).
  The user put the printed Lavoe transcription beside the sheet and asked for
  it "written the same way", and the parts they practise are Ableton clip
  exports: one channel, no hands. The rule before this drew **one line across
  the clip** (`handSplit`, voted for by the moments the hands play together).
  No line is right for music whose hands move — that score has the left hand
  on G4 in its mambo and the right hand on F4 in section C — and a short clip
  gives a line less to vote with. Measured against the two-channel file with
  its channels hidden: 24 notes in the wrong hand whole, and **12, 20 and 44**
  when the same music is cut into four-, eight- and sixteen-bar clips. Those
  were the notes on the wrong staff.
  What replaced it is what a pianist reading the clip does. At every onset
  the sounding notes are cut low/high between the hands somewhere (all in one
  hand is also somewhere), and the reading of the **whole clip** that asks
  least of two real hands wins, found exactly (Viterbi over the cut at each
  moment) — so a choice early in the clip can be overturned by what comes
  later. A hand is charged for stretching past an octave (steeply past a
  tenth), for playing on the far side of middle C, for leaping more than an
  octave, and for coming in or dropping out; a cut is charged for passing
  through a gap under a fifth, which is what keeps a triad whole; and **a held
  note stays in the hand that struck it**. On the same file: **1 note of 2122**
  (a three-octave G at a section change, a genuine toss-up), and 0, 1 and 3
  as clips.
  **The constants were not fitted to that file, and that was checked**: each
  can be halved or doubled without moving those scores, bar two — `CENTRE`,
  which is middle C and holds from A2 up to C4, and `REACH`, which fails at
  half an octave (and at an octave and a half gets the last note too; it is
  left at the octave a hand actually spans, not tuned to one file). So a
  wrong reading on a new clip is more likely a texture
  this does not model (crossed hands, a tenor melody shared between the
  thumbs) than a number to nudge; and a clip that states its hands is never
  second-guessed. **A consequence to expect**: a leap of two octaves in a
  single line goes to the other hand, so a melody with one very low note gets
  a second staff for it — which is how it would be played.
  `handsOf` remembers its reading per notes array (a `WeakMap`): the home
  screen asks for every part's hands on every render, and a lesson's notes
  are never edited in place.
- **A note is written on its hand's staff.** The printed score's left hand
  plays F4 in the intro and its right hand plays the same F4 in section C,
  one on each staff — **no split line can place both**, which is the thing to
  understand before touching this. So `targets` carry each note's hand
  (`handsOf`: stated, else read) and `staffOf` puts `L` on the lower staff
  wherever it reaches; the rests are split by the same answer. **A clip
  imported before handoff 15 carries no stated hands** — it is read like any
  other one-channel clip now, so re-importing is no longer needed to get two
  staves, only to get the file's own hands where the reading differs.
- **An accidental lasts until the barline**, on its own line or space and its
  own staff (`barAccidentals`). `spell` answers one note against the
  signature alone, so every B♮ of a C-minor bar wore its own natural — four
  on one G7 chord bar — where the score marks the first and lets it stand.
  Each bar starts over from the signature, so the next bar's first B♮ is
  marked again, as printed. A note returning to the key's alteration in the
  same bar gets its cancelling accidental. **A tied head is the same note
  still sounding**: it shows no accidental and changes nothing that is in
  force. Notes struck together share **columns** (`accidentalColumn`): taken
  from the top note down, each accidental stands in the nearest column where
  nothing nearer than a seventh already is, so a chord's sharps step out to
  the left as on the page instead of printing on top of each other.
- **The score is laid over the run's own passes only** (`LaneFrame.passes`).
  The sheet once repeated the pattern's rests for every pass the window
  touched, the count-in's included, so the piece's last bar of rests appeared
  in the bar before its first. Nothing of the score is drawn before pass 0 or
  after the last; a loop region's passes are `Infinity`. Within a pass, what
  is drawn is everything within **a bar's margin** of the window: a beam lives
  inside one bar and a tie reaches no further than the next, so anything with
  a part on screen is drawn whole and the canvas clips the rest. The trainer
  spawns instances a bar further ahead than the lane can see for the same
  reason (`loopSpan`, and the parked preview's `reach`) — a note is wider
  than its beat, and a repeat spawned only as its first beat reached the edge
  had its first notehead and accidental pop in rather than scroll in.
- **Three more numbers measured off Noto Music, and one of them is a bearing.**
  The bass clef is seated on the **midpoint of its two dots** (`0.6445em`) —
  the dots straddle the F line, and that is the font saying where the clef
  points; reusing the notehead centre would have put it half a staff out. The
  brace **fills its em box exactly** (0 to 1 about the baseline), so sizing it
  by the system's height drops it on both outer staff lines with no fudge. The
  third is the trap: `BRACE_INK_EM.x0` is the glyph's **left bearing**. Its ink
  is `0.161em` wide but starts `0.05em` right of the pen, so budgeting the
  width alone after the pen position put the system rule and the clef straight
  through the brace. For the same reason the key signature clears
  `CLEF_INK_EM`, which is **not the same for the two clefs** (`0.661em` treble,
  `0.742em` bass) — a grand staff's signature, and the gutter behind it, sit a
  few pixels further right, and `SIG_X0` is now derived rather than the hand-
  written 58 it reproduces. All of these live in `engine/notation.ts` beside
  the notehead metrics, where `tests/notation.test.ts` pins them; replace the
  font and re-measure.
- **The key signature is derived from the lesson, not authored on it.** An
  imported clip carries no key, and asking the player to name one before they
  can read the staff is a worse trade than reading it off the notes.
  `keySignatureFor` costs every signature by the only measure that shows on the
  page — how many *notes* fall outside its scale — and takes the cheapest, with
  a tie going to the simpler signature. So a bare triad, which is diatonic to
  three keys, is written in the plainest of them rather than an arbitrary one,
  and **a lesson that uses only part of a scale will honestly get a smaller
  signature**; that is the rule working, not a bug. **One note outside the
  scale is charged at half: the leading note of the signature's minor key**
  (`LEADING_NOTE_COST`), because a piece in the minor raises its seventh as a
  matter of course and that is the one accidental a signature expects to see.
  At full price the Lavoe parts — Cm, B♭ and G7, no A of either kind — tied
  between two flats and three and took the simpler, **a flat short of their
  own printed score**; at nothing a bare E major triad would be read as the
  dominant of A minor and written with a sharp on every G. Checked across the
  fifteen reference files: three change (parts A, B and C, to the print's
  three flats) and one more for the better (Gerudo Valley, six sharps to the
  four of C♯ minor). Major and relative minor
  share a signature, so there is no mode to guess. Every note is then placed
  and inked against it: bare in the key, and outside it under one of its two
  names — which one is the next entry.
  **One function says what key a lesson is in** (`lessonKey`,
  `engine/lesson-edit.ts`): the one set in edit mode, else the one read off
  `lesson.notes`. Three places used to ask, and two asked different questions
  (the raw notes on home, the targets in the trainer).
- **Which name a note outside the key takes is read off the music**
  (`spellNotes`, `engine/spelling.ts`). The staff used one rule per key —
  sharps in a sharp key, flats in a flat one, C counted as sharp — so C major
  wrote the B♭ of every C7 as A♯ and the A♭ of every F minor bar as G♯, and
  three flats wrote the F♯ that leads to G as G♭. A printed score is never in
  doubt because whoever wrote it knew the harmony; this reads the harmony off
  the notes. **The rule is the line of fifths** (`fifthsOf`): notes that
  belong together sit close on it and a note's two names are twelve steps
  apart, so each bar's notes outside the key are named, together, whichever
  way leaves the bar most compact on that line, the key itself weighing half
  what the bar's own notes do (`KEY_SHARE`). Per bar and per pitch class, both hands at
  once. Two things are heard besides, because harmony does not always say:
  **a note that steps straight up a semitone as a line is a leading note**,
  settled as one before the harmony is read and left out of it (never a note
  struck inside a chord, and only if that is all the bar does with that key);
  and **where a note goes once it stops recurring** (`RISE_COST`,
  `FALL_COST`) breaks what is otherwise a dead heat, which is the only thing
  that can name a diminished seventh. There is **no rule going down**, on
  purpose: a minor key's leading note falls to the seventh under it in every
  line cliché and is still G♯. With nothing to go on a note takes the key's
  habit — ♯1 ♭3 ♯4 ♯5 ♭7 (`RAISED_DEGREES`), which is all `spell` knows and
  what a label for a pitch on its own still gets.
  **Checked against the print**: the two Ave Maria files come out with the
  Bach prelude's accidentals bar for bar (F♯ 19–20, B♭ and C♯ 31–32, A♭ 35–36,
  E♭ and F♯ 51–52 …), the Lavoe keeps its B♮ everywhere, Song of Storms gets
  the C♯ of its A major bars and Epona's Song its E♯.
  **Tried and taken out, so do not bring them back to fix a bar**: counting
  notes that sound *together* a second time (a tune passing over a spread
  chord is not the chord — it turned the Ave Maria's bar-32 C♯ into D♭);
  holding a much-used ♯5 to its sharp name (a loop of C and F minor uses A♭
  exactly as much as one of C minor and G7 uses B♮); a price for stepping
  *down* a semitone; and the leading note as a price to weigh rather than a
  note settled first. **What it cannot do**: a bar is read as one harmony, so
  two chords far apart in one bar pull each other's notes (D♭ then G7 in three
  flats can come out with a C♭); an augmented sixth is read as a dominant
  seventh; a blues line G B♭ B C writes its B♭ as A♯. The file's header says
  the same at more length, and `tests/spelling.test.ts` is written to be read
  as bars of music.
  **One note has one name on every surface.** The roll's letters and degrees
  come from the same answer (`LaneFrame.spelt`, by `NoteInstance.index`). A
  label for a *key* — on the keyboard, under a lane of the summary, at the
  ends of a range on a home or step card — goes through `noteNameIn`: a black
  key takes the way the lesson writes that note most (`commonSpellings`,
  counted over every octave), or the key's habit where nothing has read the
  music; **a white key keeps its own letter whatever is written on it**, so
  the F key is `F4` under a bar that writes its note as E♯ and a range never
  reads "B#3 to G5". They all said `D#` for the E♭ of a piece in three flats
  before. **The MIDI monitor and the import sheet still say `D#`**
  (`noteName`), deliberately: they show what a device or a file sent, before
  there is a key to read it in.
  **A pads lesson has no such names, and `pitchNames` is empty for one.** It
  was not: it asked `commonSpellings` for the writing of lanes nobody had
  spelt, which throws on the second note of a lane — inside the render that
  puts the summary up. So the end of *every* pads run lost a render: the
  summary came up on the next one, but the toast, and the title after a
  lesson cleared, could be left as they were. It shipped with the spelling
  work and nothing caught it, because every check of that work was on a piano
  lesson. **A change to anything the summary, the steps screen or home reads is
  checked on a pads lesson played to its end as well.**
- **The `KEY` chip is the design's read-out with a way into the list added.**
  Handoff 11 §1.5 draws a plain `.field`: `gap: 5px`, `0 7px` padding, `KEY` in
  `--txt3` beside the key in `--txt`, 68.4px wide — measured off the frame. Ours
  is that plus a caret, because the design's chip only reports the key and ours
  also picks it. **Those two spacing numbers are the whole look**: for one
  commit the chip was a split control (label switches degrees, caret opens the
  list) and carried `gap: 0; padding: 2px` to suit; `NOTE | DEGREE` came back
  and took the switch job with it, the markup reverted, and the CSS did not —
  which is how it came to read `KEYC maj` inside a 2px inset. One button now,
  so the whole chip inverts when the menu is open. `DEG` in the pair is spelled
  `DEGREE` in full (handoff 12 §5).
  **The menu's `AUTO` row names what `AUTO` would give, not the key in
  force** (`autoKey` on the bar: the key set in edit mode, else the notes';
  `derivedKey` on a card). The bar handed it `keyFifths`, which is the key
  after the override — so with A major set by hand the row read `AUTO · A
  maj`, and the one row that says what you would go back to said where you
  already were. The chord menu's `AUTO` row had the same fault and has the
  same fix (`derivedChords`).
- **Degree mode is a relabelling and nothing else** (handoff 11 §1). The chip
  swaps what a note is *called* — colour, geometry, the grid and every
  timing rule are the same run either way. Piano only, like the key chip and
  sheet: a degree is a statement about a scale and a drum pad is not in one.
  A degree is read off the **letter the note is written on** (`degreeAt`) —
  the staff's own spelling in the sheet's row and in the roll, `spell`'s for a
  pitch on its own — so the two labellings can never disagree about which
  note they are naming: an A♭ on the staff is `6b` under it, never `5#`. Its
  alteration is **not** the notation accidental: it is measured against the
  scale's own version of that degree, so a G♮ in E major is written with a
  natural sign and called `♭3`. **The keyboard's white-key column is the one
  thing that is not a note's name** (`whiteKeyDegree`): it counts the scale
  along the white keys, so a white key outside the key carries its own
  letter's digit — asked as a note, E major's F♮ is E♯, the raised 1, and the
  column would count 1 1 3 4 5 5 7.
  Roll puts the digit inside the notehead where the letter was, and a degree on
  every white key of the rotated gutter with the note name pushed to the edge
  facing the roll — the name stays because it is still the key you press.
  Sheet has nowhere to put a label inside 17px of solid ink, so the digits go
  on their own row under the staff.
- **The key chip is derived by default and overridable.** `keySignatureFor`
  already reads a key off the notes; `settings.keyOverride` is the escape
  hatch, because a clip that uses only part of a scale honestly derives a
  smaller signature and only the player knows what it is really in. Majors
  only in the list: a signature names a major and its relative minor equally,
  and handoff 11 leaves which one a lesson is in open (its question 2).
- **A degree digit's ink is derived, never picked** (§1.3). A dimmed
  instrument tint on staff paper fails contrast outright — 2.27:1 light,
  1.61:1 dark — so `readableInk` walks the hue toward black on light paper or
  white on dark and stops at the first step clearing 4.5:1. Smallest shift
  that works, so the hue stays recognisable.
- **Everything is anchored on the notehead's centre, never on ink bounds**
  (§1.2). An eighth note's flag reaches right, so an ink-centred label lands
  pixels off a note whose head is exactly where a quarter's is. Every stemmed
  note is assembled — a drawn head centred on its beat, a stem at `stemX`, a
  flag at the tip — so there is **one path**, and everything else is measured
  from the beat's column and the head's centre on it (`headX`): the ledger
  through a head, the dot after it, the tie leaving it, the accidentals before
  the column and the degree digits under it. The whole note is the one glyph
  left, seated by `WHOLE_NOTE_EM`: its head's centre is `0.257em` right of
  the pen (measured off the font; the handoff names the same figure) and its
  half-width is `0.207em`, a good deal wider than a stemmed head's `0.1464`,
  and its ledger lines are longer by as much (one length for every head left
  a whole note's sticking out a pixel).
  When lone notes were glyphs and chords were drawn, a single fudged `0.13em`
  put every glyph note about 5px right of the bare heads beside it — two
  paths that disagreed about the same beat, which is the reason there is one.
- **The chord ribbon is derived, and it is a map rather than a score.**
  `chordsForLoop` costs every diatonic triad by how much of a bar it accounts
  for — a note on a chord tone counts for it, one off it counts against — and
  a tie goes to the triad whose **root the bar leans on hardest**, then to the
  one rooted on the bar's lowest note, which is what a bass line is for, and
  only then to the lower degree. Root weight comes first because a melody has
  no bass line, so "lowest note" says nothing there: B D♯ F♯ G♯ keeps three of
  its four notes under both `V` and `iii`, and only the weight on B tells them
  apart. Notes are weighted by **length × metrical position**, not
  counted: an imported clip is usually a melody with no chord track, and a
  melody states its harmony in its long notes and on its strong beats while
  filling the gaps with passing tones that belong to no chord at all. Counting
  every note equally lets a run of semiquavers outvote the crotchet the bar is
  built on. It reads from `lesson.notes` rather than `targets` for the same
  reason — `lessonTargets` zeroes any length under the hold floor, which would
  flatten the weighting it depends on. **Extra tones are additions to a chord
  already named**, never candidates of their own, and each earns its label only
  at a fifth of the bar's weight (`EXTRA_SHARE`); below that it is a passing
  note, and calling every triad a seventh would say less than calling none of
  them one. The seventh is one such addition; the **added second, fourth and
  sixth** (`ADDED_STEPS`) are the others, which is how Hooktheory's own reading
  of No One's second bar — `V(add6)`, printed `B6` — comes out of the melody
  alone. **At most one added tone**, the one the bar leans on hardest: a bar
  brushes several non-chord tones in passing and naming them all would say less
  than naming none. A sixth is written into the absolute name as a **figure**
  (`B6`) because that is how the symbol has always been spelled; the second and
  fourth have no such shorthand and keep the word. Same trade as
  `keySignatureFor`, and it fails the same honest
  way: an ambiguous bar is named confidently and may be named wrong.
  **Three things beyond note content decide a bar, and each exists because
  content alone provably cannot.** (1) *A bass line states the root.* A bar
  spanning `BASS_SPAN` semitones has two registers, and notes within
  `BASS_BAND` of the bottom vote a second time for the triad rooted on them —
  self-limiting, since the vote is the bass note's own weight, so a held root
  decides and a passing one does not. A single-register bar gets no such vote:
  a melody's lowest note is just its lowest note, which is why the root-weight
  tie-break exists at all. (2) *A prior on what songs contain.*
  `FUNCTION_FREQUENCY` is the shape of Hooktheory's major-key corpus and
  `PRIOR_STRENGTH` is how hard it leans, as a share of the bar. **Its window is
  narrow and was measured, not chosen**: on the imported No One, bar 2 prefers
  `iii` over `V` by 18.9% of the bar, so below 0.3 the prior never reaches it
  and at 0.5 it swamps the notes and every bar collapses toward `I`. 0.35 is
  the centre. This is the only thing that can separate candidates of identical
  pitch content, and that case is common: **B6 and G♯m7 are the same four pitch
  classes**, as are E6 and C♯m7. (3) *A chord's root must sound in its bar* —
  the guard the prior needs, or a bar of G♯ B D♯ F♯ gets called `I` in E major
  with no E anywhere in it. If nothing's root sounds the rule lifts, because a
  bar with notes always gets an answer.
  **Timing is read with `BEAT_TOLERANCE`, both for the metre and for which bar
  a note is in.** A clip that was played rather than drawn never lands on the
  grid — No One's beats sit at 1.99 and 3.98 — and an exact test threw the
  metrical weighting away on all of it. The two must use the same tolerance:
  split, a note 0.02 before a bar line was filed in the bar before *and*
  weighted there as a downbeat, and that one pickup note called No One's third
  bar `IV` instead of `vi`.
  `tests/harmony.test.ts` carries the clip itself as a fixture and pins the
  whole reading — `I`, `V(add6)`, `vi7`, `IV`, which is Hooktheory's, off the
  melody alone.
- **Calibration note: the harmony constants were tuned against one song, and
  `PRIOR_STRENGTH` against one bar of it.** n = 1. Treat every number in the
  block above as provisional until more clips have been through it, and
  re-measure rather than assume when they are.
  **What the clip's loose timing did and did not cause is worth keeping
  straight**, because it is easy to file all of this under "bad MIDI" and it
  is not. The clip was played, not drawn — its beats sit at 1.99, 2.99, 3.51.
  That caused exactly one thing: nothing at all, until `BEAT_TOLERANCE` was
  added, at which point a pickup note 0.02 beats early started weighing triple
  in the wrong bar and called bar 3 `IV`. **That failure was created by the
  fix and repaired by the other half of it** (`barOf` using the same
  tolerance), so it never existed in shipped code. Quantise the same clip
  perfectly and bar 2 is *still* read as `iii`, by 15.4% of the bar against
  18.9% as recorded — so **the wrong chord was never a timing problem**, and a
  drawn clip would have had it too. It is the pitch content being genuinely
  ambiguous, which no amount of timing accuracy touches.
  So a perfectly drawn clip does not make `PRIOR_STRENGTH` unnecessary; it
  makes `BEAT_TOLERANCE` inert, which is harmless — an exact onset is inside
  any tolerance.
  **The prior is the constant that can make other songs worse**, and it is the
  one to suspect first. It is not evidence from the notes; it is a standing
  bet that a bar is more likely `I`, `V`, `IV` or `vi` than `ii`, `iii` or
  `vii°`, worth up to a third of the bar's weight. A song genuinely built on
  the rare degrees gets that bet held against it in every close bar. The guard
  is `tests/harmony.test.ts`'s "the prior may lean, and may not decide": clean
  `ii`, `iii` and `vii°` bars, and the same with a passing note borrowed from a
  common chord, must all survive. If a change to the prior breaks those, the
  prior has stopped being a lean.
  **When more clips arrive, sweep rather than nudge.** The measurement that
  chose 0.35 was: take the clip, score every bar against the reading you want,
  and record the **margin as a share of the bar's weight** — then vary
  `PRIOR_STRENGTH` and find the range where every bar lands right. On this song
  that range is 0.30-0.40 as recorded and 0.30-0.45 quantised, and 0.35 is the
  centre of the overlap. Reproduce it by editing the constant and running the
  suite; the clip is already in the tree as the `NO_ONE` fixture, so a second
  song only needs adding beside it. Don't keep a standalone harness that
  re-implements the scoring — one was written for this and it would drift from
  `chordsForLoop` the moment either changed.
  **If a future clip's window excludes 0.35, do not just move the number.** A
  per-chord prior that cannot satisfy two songs at once is the wrong shape, and
  the answer is to cost *progressions* rather than chords — what actually makes
  `V` likely in No One's second bar is that it sits between `I` and `vi`, which
  a per-chord frequency cannot express. That is a bigger change and it was not
  built. Until then the honest escape hatch is the manual override, which is
  why it exists.
  **And it can still be wrong, so a bar can be named by hand.** Click its block
  and pick from the key's seven triads, or `AUTO` to hand it back;
  `stores/chords.ts` keeps that **per lesson**, because a chord is a fact about
  the material, unlike `settings.keyOverride` which is a reading preference and
  rightly global. An override replaces the derived chord outright, extras
  included: `V(add6)` is a reading of the notes, and once the chord itself is
  disputed that reading is not evidence for anything. A named bar is marked
  with a **dot, not a different colour** — the block's fill is the chord's
  function and has to go on saying that. The hit geometry is recorded by
  `paintRibbon` and read back through `LaneRenderer.ribbonBarAt`, for the same
  reason `visibleBeats` is recorded rather than recomputed: the blocks scroll,
  so working it out again a frame later names the wrong bar — and **forgotten
  at the start of every frame**, since the strip is not always drawn: with
  `NOTE` chosen, a click where it had been still opened a bar's menu. The menu's head
  names the **lesson's** bar (`lessonBarOnLane`), the one the name is kept
  against — under a region it used to count from the region's first bar — and
  its `AUTO` row reads `derivedChords`, the notes' own reading, which
  `chords` is with the bars named by hand laid over it. **Not designed** —
  built in the dropdowns' existing language, like the calibration dialog, and
  it wants drawing. **The ribbon names the run's own bars**
  (`RibbonFrame.passes`): nothing in the count-in, and nothing after the last
  pass, where it used to go on naming chords over bars with no music in them.
  Shown only
  with degrees on, because the ribbon is the harmonic half of that reading;
  empty means **hide the strip**, never draw empty blocks (§1.5). It **never
  takes a timing colour** — history is a 3px top rule and the current bar a 2px
  inner border, both in the playhead's colour, because an earlier design draft
  dimmed past chords and they read as disabled. §1.4 names four of the seven
  function hues (I blue, IV teal, V bronze, vi violet); ii, iii and vii° are
  ours, taken from the same palette. It is drawn on the lane's own canvas from
  the lane's own `xOfBeat`, so the blocks and the bar lines above them cannot
  drift — which is what lets the playhead run straight through it. The roll has
  no label column inside its canvas (the keyboard owns that column, outside
  it), so `CHORD` appears only in sheet, whose clef gutter is on-canvas.
- **Notation comes from Noto Music, vendored in `src/assets/fonts`** — never
  drawn by hand and never fetched from a CDN. Two numbers are measured off the
  font binary rather than estimated, and `tests/notation.test.ts` pins both: a
  notehead is `0.252em` tall (so `fontSize = staffSpace / 0.252`) and its
  centre sits `0.134em` above the alphabetic baseline. Replace the font and
  re-measure; do not assume they carry over. The accidentals add a third set,
  measured the same way but from each glyph's **counter** — the hole it
  encloses, which is the part an engraver lines up with the note. The sharp's
  and the natural's land on the notehead centre to three decimals, which is the
  font saying they are drawn to sit level with a head; the flat's is `0.1175em`
  and does not, because its bowl hangs below a stem that rises out of the way.
  The clef's ink runs to `0.661em`, which is what `SIG_X0` clears so the key
  signature does not sit on top of it. **Canvas cannot wait for a
  webfont** — `ctx.font` falls back silently and the frame is already painted
  — so `useNotationFont` loads it and the sheet renderer is not built until it
  is in.
- **Beamed groups are assembled; a lone note is one glyph.** Handoff 10 §1.4
  and handoff 12's own notation set both say it: *"Beamed groups have no glyph
  at all and must be assembled"* — bare heads, a 1.8px stem each, a 4.2px beam
  per subdivision stacked at 6.4px, and a half-length stub for a broken group.
  **The catalogued notation set is the reference for every figure**, decided
  with the user, and it outranks the trainer staff drawn beside it: that staff
  happens to hold no group short enough to need a beam, so its all-glyph
  content is an accident of the music in it and says nothing about the rule.
  Beaming was deleted once on exactly that misreading and the notation stopped
  being correct — don't repeat it. A **chord** shares one stem too, because
  stacking a glyph per notehead stacks a stem per head and reads as a smear.
  Since the stem-direction work, a **lone note is assembled as well** and the
  composed glyphs are down to the whole note — see the stem entry below. The
  catalogue is still the reference for what each figure looks like; it is only
  the means of drawing it that changed.
- **A bare head is the glyph's head, measured, and one function places the
  stem** — `NOTEHEAD_EM_HALF_WIDTH` (`0.1464em`, rasterised at the drawn size)
  for the head's radius *and* for where the stem attaches, `SPACE / 2` for its
  height. They were fudged multiples of the staff space before, 3% wide and 5%
  short of the glyph beside them. **`stemX` is that one function and both
  callers go through it**: two copies of the offset is the actual bug here —
  `beamGroup` kept its own `headHalfWidth(size) * 0.92`, which tracked the
  *glyph seating* rather than the head, and when that seating became per-figure
  every beamed stem stood 2.3px clear of the head it belonged to. That is what
  "the stem doesn't connect" was, and it is a two-copies bug, never a reason to
  stop beaming.
- **What the font does not give you** (§1.4): the augmentation dot is a
  combining mark with no advance width, so it is drawn. The composed figures
  are stem-**up** only, which the frames accepted and which is **no longer
  what ships** — see the next two entries.
- **Stems point the way notation points them, and that meant giving up the
  composed glyphs.** A note below the middle line takes its stem up, one on or
  above it takes it down, and what decides a chord or a beamed group is the
  note **furthest** from the middle line — ties going down, the convention for
  the ambiguous case. `stemsUp` is that rule and it reads each note's place on
  **its own** staff, so the two hands of a grand staff answer separately.
  Every stem went up before this, whatever the note, which was the single
  thing that most kept the staff from reading like a piano part: the user put
  a real engraved score beside a screenshot and asked for the score.
  The font cannot do it — its composed figures are stem-up — so everything
  but the whole note is **assembled**: a bare head, a drawn stem, and a combining flag
  (`FLAG`, U+1D16E…) mirrored about the tip when the stem is down. The whole
  note keeps its glyph, having no stem to point and a head a good deal wider
  than a stemmed one. An up-stem leaves the head's right edge and a down-stem
  its left; `stemX` takes the direction and is still the one place that offset
  lives.
  Two numbers come off the font with the rest: the quarter's ink stops at
  `1.009em` and the notehead centre is at `0.134em`, so `STEM_EM_LEN` is the
  difference — `0.875em`, 3.47 staff spaces, the 3.5 every manual asks for.
  The drawn stems used a flat **32px**, under two spaces, so a chord's stem
  was little over half the one on the single note beside it; one number now,
  and an assembled note is the glyph's twin. `FLAG_EM_TIP` is where a flag
  meets that same tip.
- **A stem's length is measured from the head nearest its tip** (`stemTip`,
  `engine/notation.ts`): a full stem, 3.47 spaces, past the last head it goes
  by — for a note, a chord and everything under one beam. That is the printed
  page: all 126 chord stems the Lavoe transcription has were measured off it
  at 600dpi (its space 47.3px), crotchets, flags and beams in both hands, and
  they end 3.2 to 3.56 spaces past their nearest head, 3.5 at the median.
  **It was measured from the head the stem starts at between 15 Sep and 25 Dec
  2026, on a misreading of that page** (`748521d` says the page does so; it
  does not). What that change was curing, stems tangled in the gap of a grand
  staff, had three other causes, all since put right: a gap of four spaces,
  beams at under half weight, and notes half the page's distance apart. What
  it cost: a chord's stem came out short by the chord's own span, so the
  Mambo's left hand, a sixth, had one space of stem past its last head — and
  a flag is three spaces tall, so it was drawn **through the heads it hangs
  from**. That is what the line-by-line review of the notation found, drawing
  every piece and looking for ink on ink.
  **Pointing away from the staff a stem is shorter**, a quarter of a space for
  every step its nearest head is past the middle line, and never under two and
  a half: the page again, 3.25 from the A♭ under a C, and 2.97 to 3.01 from
  the low G of all 96 of the octaves' stems. It is what keeps one hand's stems
  out of the other's staff.
  **A flag still has to hang on it.** On an up-stem it hangs clear of the
  heads, so the stem may come down to the flag's own height (`FLAG_SPACES`,
  the font's ink); on a down-stem it curls back up beside them, so the stem
  keeps its full length, and a quarter of a space more for two flags, whose
  ink is that much taller. And a stem from far outside the staff **reaches the
  middle line**, as every engraved one does: a note four ledger lines up whose
  stem ends in mid-air above the staff reads as belonging to nothing.
  A **single** note inside the staff is what it always was, one head being
  both ends. The user was shown the three side by side (their page, before,
  after).
- **The beam's weight is the printed page's; every other rule on the staff is
  not.** `BEAM_H` is `0.553` of a staff space, measured off the Lavoe
  transcription at 600dpi where its space is 47px and its beams are 26px. It
  was `4.2px` — `0.247`, under half — which is why a beamed bar read as a
  tangle of hairlines rather than one stroke. `BEAM_GAP` is beam-to-beam: the
  beam plus the standard `0.25` separation, that separation being the one
  number not measurable here, since the piece is quavers throughout and has no
  stacked beams.
  **The staff lines, stems, barlines, ledgers and notehead rim were changed to
  match the page too, and that was reverted at the user's request** — they want
  the existing line weights kept and only the beams adjusted. Don't re-apply
  it: `LINE_W` 1.4, `STEM_W` 1.8, `BARLINE_W` 1.8, `LEDGER_W` 2.6 and the
  2.2px head rim are deliberate, and so is the absence of any device-pixel
  snapping. The measurements are in the history if they are ever wanted
  (staff line, stem and barline all measure `0.128` on the page, ledger
  `0.213`), but the decision went the other way.
  Three treatments were rendered against the Lavoe MIDI and **A was chosen**:
  print-weight beams at the existing note spacing. B added the page's own
  2.4-space spacing and more stem clearance but cost a bar of lookahead; C
  kept the beams lighter at 0.40.
- **A beam stack is reserved inside the stem, not added on top of it**
  (`stemTip`'s `stack`). A stem is measured to its *tip*, and a beam then grows
  back **toward** the notehead, so a space of stem is kept clear between the
  nearest head and the innermost stroke whatever the stack weighs: `BEAM_H +
  (depth - 1) * BEAM_GAP`, `ScoreBeam.depth` being the most strokes on any one
  stem. A full stem past the nearest head has that room to spare under two
  beams; it is felt under three, on a stem that points away from the staff.
  "On no one it looked odd with the notes that were close to the glyph" was
  the short stems' doing: one space past the head, a `0.553` beam left `0.45`
  of visible stem, and the group read as heads stuck to a slab.
  **In two voices the direction is not the note's to choose**: the upper
  voice's stems go up and the lower's down wherever they sit, and `stemsUp`
  decides only for a voice alone in its bar.
- **Beams run to the half-bar for plain eighths, and to the beat for
  everything else.** Beaming by the beat is what `beamGroups` builds, and it
  is correct — but a running quaver passage engraved that way comes out as a
  row of two-note groups, where printed music beams it in fours. `joinEighths`
  is a pass over the finished groups that merges adjacent ones sharing a
  half-bar. Deliberately a post-pass and deliberately narrow: **only plain
  eighths join**, so a sixteenth keeps its group on the beat where the
  subdivision has to read, and a broken group — the dotted eighth against a
  sixteenth that the beam stubs exist for — is never swept into a longer beam.
  Only in a metre the half-bar divides, so 3/4 stays on the beat. The
  consequence is that **a beam now crosses the beat line** and the old test
  saying it never does is gone; what it may not cross is the half-bar.
  A run of one is carried as far as the join and dropped after it, which is
  how two eighths straddling beat 1 come to be beamed at all.
- **The augmentation dot was inside its own notehead.** `DOT_GAP` was 7px from
  the head's **centre** and a head's half-width is 9.88px at this staff size.
  It is measured off the head's right edge now (`DOT_CLEAR`) — the rightmost
  head's, so a chord with a second in it keeps its dots in one column.
  Nothing caught it because a dotted figure needs an onset gap of exactly 1.5
  beats and no built-in lesson has one — it took a probe written for the stem
  work. **Which space a dot sits in is the score's** (`ScoreHead.dot`): a note
  in a space keeps its dot beside it, and a note on a line takes the space
  above — a dot on a line cannot be seen — or the one below when a
  neighbour's is already there.
- **The degree row's drop is derived too, and its clearance is read off the
  design's own number.** Handoff 11 §1.2 puts the row 35px below the bottom
  staff line, which is right until the music goes under the staff: A3 puts its
  notehead *centre* 34px down, a pixel off the row's centre, so the note and
  the digit naming it are drawn on top of each other. `degreeRowDrop` keeps 35
  unless what the score writes under the staff would collide, then moves the
  smallest amount that clears — the same trade `sheetPxPerBeat` makes.
  **`DEGREE_CLEAR` is 3.5px because that is the gap 35 already leaves at C4**,
  one ledger down and much the commonest note under the staff; deriving it
  that way means every lesson the design drew stays exactly where it drew
  them, and the built-in `First Chords` bottoms out on precisely C4 and does
  not move.
  **What the row clears is the score's lowest ink, not its lowest notehead**
  (`reach`). Once a staff could hold two voices the lower one's stems point
  down whatever its notes are, so a held middle C under a melody hangs three
  and a half spaces under the staff (two and a half since its stem points away
  from it) with its ties beside it, and the row sat across all of it — the
  last four bars of the imported Ave Maria arpeggio.
  `reach` measures everything the score writes outside its staves (heads,
  stems and their beams, ties, accidentals, dots, rests) with the functions
  that draw them, once per score and zoom. The price is that one low passage
  moves the row for the whole lesson; a row that moved only while the passage
  was on screen would be worse. Off the whole score, never what is on screen:
  the row has to hold still while the music scrolls.
  **The system is placed by the same measure.** Centred in the field, unless
  the score's highest ink, its lowest or the degree row would leave it — a
  part four ledger lines above its staff had its top notes cut off at the
  window's floor. Then it moves the least that keeps them in
  (`SYSTEM_MARGIN`), and where the field cannot hold everything it centres
  what there is. A loop region is a score of its own, so the staff and the
  row can sit a little differently in a region than in the whole lesson;
  they never move within a run.
- **The degree row is written by the score and set once for the lesson.**
  `Score.degrees` is a group for every struck beat: what is struck there on
  either staff, low to high, **each degree once**, named as the staff above
  spells it. The row named every note until it was put beside a montuno,
  which doubles each note at the octave in both hands: six digits on every
  quaver, on beats 34px apart, each group printed over the next. The octave
  is on the staff above; what the row adds is the degree, and `6 1 3` says
  everything `6 1 3 6 1 3` did. (It reverses an earlier line here, that a
  two-hand unison rightly shows both digits.) A degree is named for the
  lowest note that has it — in a one-hand step, the lowest the player is
  asked for — and wears that note's hue.
  **How it is set is `degreeRowFit`**: the design's 12px digits 4px apart
  wherever every beat's group stands clear of the next, which is every lesson
  the design drew, and otherwise the least squeeze that clears — the gap
  between a chord's digits first, down to 2px, and only then the type, down
  to 9px. **One setting for the whole row**, off the whole pattern: digits
  that tightened only where the music was dense would read as two kinds of
  label. The Lavoe intro's `3 5# 7` on each quaver sets its row at about
  10px. Past the floor the row is left to collide; nothing readable is
  smaller. Not designed — the frames draw one digit a beat — so this wants
  drawing like the calibration dialog does.
- **What a note is worth on the staff comes from its written length, never
  from the gap to the next onset.** `TargetNote` carries **two** lengths:
  `duration`, which answers "is this a hold and how long must I keep it down"
  and is zeroed below `HOLD_MIN_BEATS` because a short note is not a hold; and
  `written`, the length the clip actually carries. The score reads
  `written`.
  It used to read `duration` and fall back to the **gap** whenever that was
  zero — which is every quaver at every tempo, since the hold floor is 0.75
  beats. Wherever a note is shorter than its slot the fallback is simply
  wrong: in the imported Lavoe montuno, onsets at `0, 0.5, 1.5, 2.0` are all
  quavers, but the one at 0.5 is a quaver *and a quaver rest*, so the gap made
  it a **crotchet**. Crotchets carry no beam, so a passage printed as beamed
  fours was drawn as alternating quavers and crotchets — and **no amount of
  fixing the beaming rules could have reached it**, because by then the figure
  was already wrong. The gap survives only for a note with no length at all: a
  pad hit, or a clip whose note-offs never arrived.
  This is the same trap the chord ribbon already names — it reads
  `lesson.notes` rather than `targets` for exactly this reason. The staff
  cannot do that, because a loop region rebases the beats, so both lengths
  travel on the target instead and neither is re-derived.
  **A length is spelled, not rounded** (`spellLength`). One figure where one
  fits; otherwise figures tied together: cut at every barline, and inside the
  bar the longest figure that may stand where it is (`mayStand`) — on its own
  grid or half way between, and **never hiding a beat twice its size unless
  it starts on one**. So a crotchet may sit across the middle of a beat pair
  (quaver, crotchet, quaver: the montuno's own figure), but a note across the
  half-bar is cut there and tied, because the reader needs to see beat three.
  Before this a note held over a barline was the nearest single figure, which
  is a different rhythm, and the bar it started in did not add up.
  A tie runs from each head to the same note's next figure, curving away from
  the stem, or away from the other voice when there are two. **It is never
  left out for want of room** (`tieSpan`, `engine/notation.ts`): it stood
  3px clear of both heads and was dropped under 9px of air between them,
  which the scrolling staff and a page spaced by time never come to and a
  line set as printed, or closed up to its pane, does. Its clearances give
  way first, the tie keeping 6px of length between them — its two
  clearances together, a third of a staff space — and with less air than
  that it is as long as the air; only heads that touch have none. Every tie
  of the lessons there are is drawn exactly as it was on the scrolling
  staff (their closest tied pair leaves 14.2px of air), on a page by time
  (13.8) and on a step written out by time in a pane of 258px and wider
  (12.2 at 258, 13.5 from 280): the rule changes under 12 (314 screens
  redrawn, identical). **It is not a rule of printed lines alone**, which
  this said at first: a by-time step in a narrower pane, the one already
  too small to write a bar in, squeezes its tied pairs under 12 and they
  follow it (seen by the last reader: results, steps and monitor all up in
  an 1180px window, a 220px pane, its five ties 3.6 to 6px long where they
  were 3),
  and a clip can set a tied pair that close by time, a head across the stem
  tied to a plain one. Under 6px of air the tie fills the air and touches
  both heads, where it kept up to 1.5px clear; no printed line in a pane of
  280px and more comes near that (least 9.9). Under a third of a space a tie is a
  speck, which is why a printed line also gives a tie room (the `AS
  PRINTED` entry). **On a line closed up to its pane that room closes with
  the rest**, to about 10px at the tightest, and the tie there is its 6px,
  2 clear of each head. It kept 3px first, and was a tick 4px long between
  two full clearances: there, and hard to read as a tie (the reader who
  checked the tie's room said so, and it was seen in the browser before
  and after). The tied figure
  is `struck: false`: drawn, and inked from the note it continues, but not a
  target, not in the degree row, and silent about its accidental.
  A length no chain of figures can spell — a triplet's third of a beat —
  still gets the single figure nearest it. **There are no tuplets**: three
  tied fragments would misstate the rhythm worse than one approximate quaver,
  and a bracketed 3 is not built. `mayStand` also assumes beats pair up, which
  is 4/4 and 2/4; 3/4 is spelled legally but not always as printed.
- **Silences are drawn, and a rest belongs to a voice on a staff.** The
  score finds them from the same lengths the figures come from: within each
  bar, whatever a voice's notes leave uncovered (`silenceRests` writes one
  stretch out).
  **Per staff, never per system** — the two hands rest independently and
  constantly. In the imported Lavoe the right hand has 14 silences and the
  left 38 and almost none coincide, so one set derived from the merged onsets
  would find only what both hands happen to share. A staff with nothing in a
  bar gets that bar's whole rest, **centred in the bar** rather than on its
  first beat (`wholeBar`): it is a statement about the bar, and nothing
  happens on the downbeat.
  Two engraving rules shape the decomposition and both are in `silenceRests`:
  a rest **never crosses a barline**, and never crosses a metrical boundary
  coarser than itself — enforced by only placing a value on a multiple of
  itself, so a silence from beat 0.5 to 2 is a quaver rest then a crotchet
  rest and never one dotted crotchet on an offbeat. No dotted rests at all.
  A silence covering a whole bar is **one whole rest** whatever the metre;
  4/4 reaches that by the greedy fill anyway, 3/4 would not. A length no
  undotted figure can spell — a tuplet — draws **nothing**, because the
  nearest figure would misstate the rhythm.
  **A beam stops at a rest.** `beamGroups` takes the voice's rest beats and
  breaks a run across them, and `joinEighths` will not merge across one
  either. Without it the half-bar rule swept a beam straight over the quaver
  rest in the Lavoe's opening bar, which reads as a run of notes that is not
  there; the printed score breaks its beam either side.
  Seating is measured, not guessed (`REST_SEAT`). A **whole** rest hangs from
  the fourth line, a **half** sits on the middle line — the two occupy the
  same space and are told apart by hanging against sitting, which is why they
  need different anchors — and everything shorter is centred on the middle
  line, which the font confirms by measuring the quarter, eighth and
  sixteenth ink centres within a thousandth of each other. Verified by
  rasterising: the whole lands on steps 6→5, the half on 4→5, the rest on 4.
  A rest takes `palette.txt` and never a timing colour: a silence is notation,
  not a result, so it stays outside both colour languages.
- **An imported clip is put back on a grid, and `lessonTargets` is where.**
  `engine/quantize.ts` finds the grid (`gridFor`) and snaps onsets and note
  ends onto it; `lessonTargets` applies it, and `lesson.notes` keeps the raw
  timing — the chord ribbon still reads that, for the reason it gives.
  **That seam is the whole of the design**: it is the single funnel the
  scorer, the transport and all four renderers come through, so the beat a
  note is drawn on and the beat it is graded on are the same number.
  Quantising further downstream would separate them, and the playhead is the
  grading line. A lesson that carries its grid (`Lesson.grid`, a song file's
  section) is put on that one and not searched: a few bars cut from a played
  file are too few to find their own.
  **What it fixes is not cosmetic.** A clip that was played rather than drawn
  — the imported Ave Maria arpeggiates at 0, 0.5, 0.99, 1.469, 1.979 — has no
  grid at all, and `sheetPxPerBeat` scales the staff so the *closest* pair of
  onsets clears `MIN_NOTE_GAP_PX`. Its closest pair is a melody note landing
  0.031 beats before the chord under it, which asks for **1090 pixels a
  beat**: the sheet drew an empty staff and nothing else. Its rests and its
  beams were wrong on the same clip for the same reason. The chord
  ribbon's own `BEAT_TOLERANCE` is this problem solved once, locally, for one
  reader; this is it solved upstream for all of them, and the ribbon's
  workaround stays because it reads the raw notes.
  **The grid is found by fit and paid for by fineness**, and both halves are
  needed. Fit alone: each candidate in `GRIDS` is scored by the mean distance
  from a moment to its nearest grid point *as a share of that grid's
  spacing* — normalised, or a fine grid wins by being near everything. On the
  Ave that runs 21.2% at the beat, **8.7% at the quaver**, 23.2% at the
  triplet, 15.2% at the semiquaver: a real trough at the value the piece is
  in, which is why this is a search for the best fit and not the coarsest fit
  inside a tolerance. A *maximum* offset cannot do it — that clip sits at ~50%
  against every grid, because a sung line genuinely is off-grid in places.
  But a finer grid is **never a worse fit**, so an outlier buys one: a clip of
  plain crotchets with one expressive note at 6.37 is exactly on every grid
  but that note, and 6.37 is a hair off 6.375, so the semiquaver grid scores
  0.4% against the beat's 3.1% on the strength of the one note that is not in
  time. `FINENESS_COST` (0.03 a step) is the charge that stops it. Its window
  was measured from both ends: under 0.125 keeps the Ave's quaver, over 0.009
  keeps the expressive clip on the beat.
  **A clip already exactly on a grid is taken at its word** and never scored
  at all — that is the first loop in `gridFor`, and it is the whole library.
  It is a separate question from the one above, not a shortcut past it: an
  authored dotted quaver sits *on* a sixteenth grid where an expressive note
  merely lands near one, and only exactness tells them apart. Without it the
  fineness charge rounds a 0.75 hold up to a full beat, which is a different
  exercise. `tests/quantize.test.ts` pins every built-in as unmoved.
  **Both ends of a note are moments** (`momentsOf`), because a length can be
  finer than the onsets around it — whole notes on the beat with one dotted
  quaver among them read as a one-beat grid from the onsets alone. And a
  length is snapped by moving the note's **end** onto the grid, not by
  rounding the length: a note struck early and released late is wrong at both
  ends, and rounding the length leaves the release off the beat it was aimed
  at.
  The cost is that a clip played with swing or rubato is graded as though it
  were even. For a trainer that is the right way round — the exercise is to
  play in time, not to reproduce someone else's wobble.
  **The same note twice at one beat is one note** (`lessonTargets`, after the
  snap): a clip that doubles a note — two takes merged, or two onsets a hair
  apart that land on one grid point — used to make two targets on one key at
  one moment. One strike can only ever resolve one of them, so the other was
  swept as a miss on every pass and **a perfect run could not score 100%**.
  The twin with the longer written length is the one kept.
- **A clip is as long as its music, and a bar is counted in quarter notes.**
  Two things the importer (`engine/midi-file.ts`) has to decide for itself,
  because the file does not say them the way the app needs.
  **How many bars** (`clipBars`): up to the bar line nearest the end of the
  last note, and never short of a bar a note starts in. Live writes a clip's
  end-of-track where its last note stops, not where the clip does (checked
  against Ableton's own forum and against the four exported parts, which end
  exactly on a bar), so the length is only what the notes show — and it used
  to be read off where they **start**. A clip whose last bar holds only the
  rest of a note tied into it came out a bar short: a four-bar loop imported
  as three, went round a bar early and drifted a bar against its own set on
  every pass. *Nearest*, not next: a chord let ring a beat past its bar is a
  hand, not another bar of music, and half a bar or more is. Read on the
  clip's own grid, so a last note struck a hair before a bar line gets the
  bar it was aimed at instead of landing on the pattern's end. Across the
  fifteen reference files it changes three: the two Ave Marias go from 79
  bars to 80 (the final chord is written out) and Song of Time from 26 to 27;
  the Lavoe parts are untouched. **A clip already in the library keeps the
  bars it was imported with**; import it again to get the new count.
  **How long a bar is** (`quartersPerBar`): a beat is a quarter note
  everywhere in this app, so a bar is as many quarters as its signature
  holds — 6/8 is three, 12/8 six, **2/2 four**. It read 6/8 and 2/2 as two,
  the beats a musician taps, against note times still measured in quarters:
  every bar line after the first was in the wrong place and the count-in was
  part of a bar. Cut time is how a great deal of salsa is written, so a chart
  exported from a notation program came out as twice as many bars of half the
  length. A bar that is not a whole number of quarters (7/8, 9/8) is doubled
  until it is. **Not done, and it is a limit:** compound time is not counted
  in its own beats — a 6/8 bar is clicked, beamed and signed as 3/4. Bars of
  the right length are the part that cannot be done without; a dotted-quarter
  beat would be a different beat for the transport, the scorer and the score.
  Two parser faults went with these. **Running status is a channel message's
  to leave behind**: a meta or sysex event was taken for it, so a file that
  carries its status across one had the next event's data read as a meta
  event and lost the rest of the track. **The open-note table is per track**:
  ticks start again with each track, so a note one track never closed was
  "ended" by a note-off in the next. And a file cut short after a delta time
  says `Unexpected end of MIDI data` rather than throwing a `RangeError`.
  **The parser keeps to each track's own length** (the external audit of Dec
  2026): an event is read inside the chunk that declares it and no further —
  a track that ended mid-event used to read on into the next track's header —
  a variable-length quantity past the four bytes the format allows is
  refused, and so is a header shorter than its six bytes. **A file cut short
  is refused whole**, where it used to import whatever had been read before
  the cut: half a clip that looks like a lesson is worse than a message. So
  is a track that says it is longer than the file, and a header that counts
  more tracks than the file holds. The cost is the audit's own, stated: a
  damaged file that another program would still open is not imported here.
  No well-formed file is refused that was read before (3,000 generated ones
  and the fourteen reference files read the same either way). A chunk that
  is not a track is still an error, as it always was, and not skipped. **A clip that parses and still cannot be a
  lesson says why** (`importResult.error`): the dialog used to come up with
  nothing in it. And the dialog's instrument is the file's own reading until
  one is picked (`importInstrument` unset), where it was found by building
  the lesson a second time.
  A lesson's notes no longer carry `velocity`: the importer wrote it and
  nothing read it.
- **The scheduling window never opens behind the playhead**
  (`Transport.advanceScheduler`). The caller is the frame loop, and a frame
  loop stands still while its window is hidden or covered; the audio clock
  does not. The first frame back used to be handed every beat that had gone
  by, and an event scheduled in the past sounds at once — a whole gap's worth
  of clicks and guide notes in one burst. They are skipped now. The notes of
  the gap are still swept as misses, which is what happened to them.
- **Every repeat of a finite run is spawned, once, in order** (`nextRepeat`,
  `spawnThrough`). That last sentence was not true until this: the
  frame spawned only the repeats the lane could see, and a frame loop stands
  still while its window is hidden, so the repeats that went by in the gap
  were never spawned, never swept, and never counted. The run was marked on
  the few notes either side of the gap. Measured in the browser, the audio
  clock carried past the run's end in one step: First Chords counted **3 of
  its 88 notes**, Backbeat 2 of 64, a step of El Día 8 of 104; all of them
  now. A run nobody played could be marked on three notes. So a finite run
  spawns every repeat up to the last one in view, and **`pruneBefore` runs
  after the sweeps**, never before: a repeat is dropped only once its misses
  are counted and its holds closed. A miss raises its flash on the keyboard
  only for a repeat the lane is showing; a gap's worth at once would be a
  flash of nothing. A loop region never ends, so it still spawns what is in
  view and no more. **A strike brings its own repeat with it** (`strike` asks
  `spawnThrough` too, as far as the repeat after the one its time falls in):
  with the window covered the controller goes on and the frames do not, so a
  note played on its beat in a repeat no frame had reached hit nothing and was
  charged as wrong, and the first frame back, now spawning that repeat, swept
  the same note as a miss — two charges for a note played right, where there
  had been one. First Chords played clean through a window covered for four
  of its eight repeats was 64 perfect, 24 wrong and 24 missed, a run of 57%;
  it is 88 perfect, and the same gap with nobody playing is still 44 misses.
  This half is ours, not the audit's: its review found the second charge.
  **A loop region's strike brings its repeat too**: the first version gave
  it to a finite run only, on the reading that a region spawns what is in
  view and no more, and a region drilled with the window covered charged
  every note played in time as wrong (46 wrong, where none was).
  A count that starts
  again with each run is what all of it stands on (`park()` resets it);
  without that a second run has no notes and finishes clean.
  `tests/trainer.test.ts` drives `useTrainer` itself across such a gap, with
  the audio clock, the frame loop and the stores faked; it is the place for
  the next rule of the run loop that a browser check found.
- **`MIN_NOTE_GAP_PX` is two staff spaces, and it was measured.** Taking every
  adjacent pair of note columns across the three pages of a printed piano
  transcription and normalising by its own staff space (23.7px at 300dpi):
  52% of 471 pairs land between 2.0 and 2.5 spaces, median 2.47, and the tail
  under 1.5 is chords containing a second, drawn head-beside-head, rather than
  successive notes. Ours was **22px — 1.29 spaces**, about half the page, which
  on a montuno of continuous quaver chords left two pixels of air between one
  notehead and the next. Note that the *minimum* is a red herring: the printed
  minimum is 1.2 spaces and ours was 1.29, so a min-to-min comparison says we
  were fine. It is the **mode** that matters.
  Two spaces is the floor of the printed band rather than its median, and the
  difference is paid in lookahead — on that piece 2.0 shows four bars where
  1.29 showed five and 2.4 would show three and a third. A scrolling trainer
  has to keep something on screen to read into, so it takes the bottom of what
  print considers normal.
  **Two spaces is for the pace the music moves at; a quick note passing
  through gets 1.2** (`QUICK_NOTE_GAP_PX`) — the printed minimum above, a
  chord's second, head beside head with a stem between, which is the same
  picture as one note followed a step away by another. Two spaces used to go
  to whichever pair was closest, so one sixteenth passing through a bar of
  quavers set the zoom for the whole lesson: the practice El Día de Mi Suerte
  has 108 of them (the left hand's passing C), and every step with one was
  drawn **twice as wide** as the same music without — 136px a beat against
  the 68 of the user's own songs, which they saw side by side and asked to
  have as compact (20 Dec 2026). Those steps are now a fifth wider than the
  user's songs (81.6), less on a wider window, and no wider from about
  1,830px across, where the roll's own five bars are wider than both.
  **One space was tried**, which keeps them exactly as wide: each passing
  note's stem then runs through the head beside it. If the user asks for the
  last fifth, that is the trade to put to them.
  A pair is **quick** when it is closer than the **pulse of its bar** — the
  gap half the bar's time is spent in or under — so a bar that *runs* in
  sixteenths keeps them two spaces apart; and only where nothing stands
  between the two heads but air (no accidental before the second; no dot,
  flag, head across the stem or tie after the first; no rest at either; no
  voice stepped aside; not the same line twice). All of it is `zoomGap` in
  `engine/score.ts`. Measured across all 74 piano lessons there are (the
  built-ins, the song files and the user's fifteen reference files), it moves
  the zoom of the twelve practice steps with passing sixteenths and nothing
  else. The pulse is the bar's and not the lesson's so that a bar of running
  sixteenths in a slow lesson is not read as passing notes.
- **Sheet's zoom is derived, not fixed.** §1.7 leaves it open: at 60px per beat
  a sixteenth falls 15px after its neighbour while a notehead is 19px wide.
  `sheetPxPerBeat` keeps the roll's five bars unless the score's closest pair
  would collide, then zooms in until it clears — so nothing is ever drawn
  colliding and nothing zooms further than it must. The pair is the closest
  two beats **anything is drawn at** (`Score.beats`): a tied figure and a rest
  need their room as much as an onset does. The score hands the zoom its gap
  (`Score.gap`) with a quick note passing through already counted at the room
  it needs (the entry above).
- **One tempo range, `TEMPO_MIN`/`TEMPO_MAX` in `engine/types.ts`, and both
  controls read it.** There were two: the transport readout clamped to 50-160
  while the import dialog offered 40-240, so a clip could enter the library at
  a tempo the bar could not express. The imported Lavoe montuno is 200 BPM and
  *displayed* as 200, because a lesson sets `bpm` directly and nothing clamps
  it — but the first touch of the readout, a drag or an arrow key or a typed
  number, ran it through `applyTempo` and snapped it to 160 with **no way back
  up**. Importing must not be a one-way door, so the ceiling covers anything
  the importer will take.
  The built-in lessons run 70-98, which is why 160 was never felt. The aria
  bounds on the readout were a third copy of the numbers and are bound now.
  `Transport.setBpm` has never clamped and still doesn't — `applyTempo` is the
  one gate, which is what made this a single-line fault with a two-file cause.
  **The import dialog's field was the other way past the range.** Its `min`
  and `max` only colour a number field; nothing stopped 999 being typed, or
  the field being cleared, and the dialog passed on whatever it held: a clip
  joined the library at 999 BPM, and one imported with the field blank was
  stored with no tempo at all and **dropped by `isUsableLesson` on the next
  launch** (both reproduced). It reads the field through `tempoFromText` now
  and falls back to the clip's own tempo.
- **The bar's icons are SVG paths, not characters.** Volume, import and Ableton Link carry path data copied verbatim from handoff 08. They were a system glyph (`⇪`) and hand-built curves before, and that is exactly why they drifted from the drawings — a character is at the mercy of the font stack and the platform's rasteriser. **Do not substitute a font character, an emoji, an icon-set component, or rebuild the curves from `border-radius`.** They ink from `currentColor`, which `.ico` sets to `--txt2` — the same value handoff 08 names for both themes.
- **A fader at zero is the switch; there is no `GUIDE | CLICK` pair.** Both
  were gates on *scheduling audio* and nothing else — neither touched the
  scorer, the frame or the run — and each already had its own bus fader in the
  mixer, so the pair was a second way to say the same thing in the one row that
  is tight for width. `useTrainer` now gates on `settings.volGuide > 0` and
  `settings.volMetronome > 0`, still skipping the scheduling rather than
  playing into a silent bus. Don't reintroduce the toggles.
  **A fader only sets its setting**; one watcher a bus (`MIXER`) tells the
  audio engine, for a level moved by hand and one read back from the store
  alike. The handler used to tell the engine as well, so every move was sent
  twice.
  **`volGuide` defaults to 0**, because the pair's own default was off: the
  guide's toggle was session state that began every run off, so nobody has
  ever heard the guide without asking for it in that sitting, and a fader
  defaulting to 0.6 would start playing the lesson at them. `busLevelsFrom`
  is the migration and is pure so it can be tested: an old store is recognised
  by its `metronome` flag still being there, and restores to what it *sounded*
  like — click silent if the flag was false whatever its level, guide silent
  always. That costs a returning player a guide level they never actually
  used, which is the price of not surprising them with sound.
- **Home-bar-only controls**: the instrument switch, the Ableton Link toggle, the import button and the **MIDI device chip**. All four are decisions made *before* a run — what to play, what is plugged in, what is in the library — and the trainer bar is the one that is tight for width. Link stays joined once you start; there is simply no toggle mid-run, and the device is the same. The chip was the last one still drawn in both bars, which the Link toggle's own comment had already argued against. The connection is untouched by the move: it lives in Tauri state (invariant 5) and the port stays open across the screen change. Its LED goes with it, so **the trainer no longer reports whether a device is connected** — a run you can hear is the same fact, and the monitor is there for the detail. `openMenu` is cleared on any view change, because half the bar's menus belong to one screen and the flag also lifts the bar and suppresses every tooltip while it is set. **The instrument on screen is the current lesson's** (`lessons.current.instrument`) and is kept nowhere else: the switch selects the first lesson of the other kind. A `settings.instrument` ref used to mirror it, kept in step by a watcher on the lesson — a second copy of one fact with nothing of its own to say, and it is gone.
- **The MIDI device is remembered by name and reopened at launch.**
  `settings.midiDevice` holds the port picked from the menu — by name, since
  an index is only a position in today's list. `portToOpen`
  (`engine/midi-port.ts`) is the rule: the remembered name if it is present;
  nothing at all after Disconnect (`null`), which is a request and must not be
  undone behind the player's back; otherwise, and on first run, the first port
  that is not a controller's **DAW port**. A Launchkey lists two — MIDI (keys,
  pads, wheels) and DAW (the control-surface conversation with Live or Logic)
  — and only the first is playing. An automatic pick is never written back, so
  a remembered device that is unplugged today still wins when it returns.
  While nothing is open, `autoConnect` rescans quietly every 3s, which is what
  catches a controller plugged in after launch. With a port open it goes on
  scanning for one thing only: whether the device is still there (below).
  **The listener is up before Rust is asked to send** (`useNativeEvent`, in
  `composables/tauri.ts`, the one place the frontend reaches Tauri). `connect`
  opened the port and then began to listen, so what a controller sent in
  between was lost; and two connects at once each found no listener and each
  registered one, after which every note arrived twice. One registration
  now, shared by everyone who asks for it, tried again by the next asking if
  it failed, and taken down with its scope — a listener that arrives after
  its scope has gone is removed as it lands. `tests/native-events.test.ts`
  fakes the Tauri API for both bridges.
  **Its DAW port is opened too, for drum pads only** (`dawCompanion`, and
  `open_midi_companion` in `midi.rs`, held in `MidiState.companion` beside
  the main connection — invariant 5 applies to both). A Launchkey's pads
  leave the MIDI port for the DAW port the moment a DAW takes the controller
  over — Ableton's script does as soon as Live opens, and Novation's guide
  says Drum mode then reports on the DAW port, channel 10 — so the user's
  pads went silent in Melodable whenever Ableton was running, while the keys
  (which stay on the MIDI port) worked. Only **note on/off on channel 10**
  from it reaches the trainer (`reachesTrainer`): the rest of that port is the
  control-surface conversation (encoders, session pads, buttons), which would
  arrive as wrong notes. **The monitor shows the port whole**, each row marked
  with a green ring rather than the amber dot, and a notice row says whether
  the port opened, failed, or was not found — because with the companion in
  place the user's pads *still* went silent under Ableton, and nothing on
  screen could say which of those it was. The filter lived in Rust at first;
  it moved up so the traffic it drops could be seen. **Still open**: read the
  monitor with Ableton running before changing the filter. macOS lets both apps read the port; Windows
  opens ports exclusively, so there the companion may fail while Live holds
  it, and the failure is only logged. Type-checked against stubbed
  `midir`/Tauri signatures — this container cannot build the Tauri crate —
  and not yet run on the user's hardware.
  **A device unplugged while open is noticed, and reopened when it is back**
  (handoff 16d, the user's yes of 23 Dec 2026). midir reports nothing when a
  port goes, so the connection used to stay in `MidiState` looking alive, the
  chip went on saying connected, and re-plugging needed a pick from the menu.
  What does say it is the port list: Core MIDI leaves an offline device's
  endpoints out of it. So `autoConnect` goes on scanning with a device open,
  and a scan that finds it gone (`useMidi`'s `lose`) closes both connections,
  lets go of every note the device had down (`releaseHardware`, as on any
  change of device — their note-offs will never come, and the keys stayed
  lit), and keeps its name in
  `gone`. **While a device is gone it is the only one opened by itself**
  (`portToOpen`'s third argument): another device plugged in meanwhile is
  not taken in its place, wherever the gone one was picked from. Picking a
  device, or Disconnect, ends the wait. **No scan during a run with a device
  open**: it asks the OS for its ports on the main thread, which carries the
  notes in too, so a run is left alone — it keeps going on the computer
  keyboard (the second half of the user's yes) and the first scan after it
  notices; a key held on the device stays lit until then. With nothing open
  there are no notes to delay, and the scan goes on through a run: a device
  plugged back in mid-run is reopened then. **The chip keeps the name with its light
  off**, and its menu says the device was unplugged and will reconnect by
  itself, where it said "No devices found"; there is no Disconnect row, there
  being nothing connected. That was the handoff's own first suggestion, not a
  drawing (its question 1), and it wants drawing; whether the trainer says
  anything when the device goes mid-run (question 2) was not answered, so it
  says nothing. The monitor logs `device gone` and `device back` notices,
  under the device's own dot: `useMidi` says which port a notice is about,
  and these two wore the DAW port's green ring.
  **The bridge does one thing at a time** (`inTurn`, `useMidi`). A scan, a
  pick, a Disconnect and the app's own reopening each ask Rust for several
  things in turn and set what the chip says in between, and nothing kept
  them apart — with the scan running every three seconds, each of the
  others could land in the middle of it. Shown with Rust faked as the queue
  it is (`tests/midi-races.test.ts`): a device picked while the scan that
  found the old one gone was in flight was opened and then closed by that
  scan's own close, the chip saying connected over a port Rust did not
  hold; Disconnect in the same moment left the chip waiting for a device
  nobody was waiting for; a pick made while a device was being reopened
  left Rust on one device and the chip on the other. Each waits its turn
  now. **A pick is opened by the name it was picked under** — by its turn
  the list may have changed, and the same place in it is another device —
  and **the app's own reopening gives way to it** (`connect(i, true)`: only
  if nothing is open by its turn). None of it was seen on hardware; the
  windows are a few milliseconds wide and open once every three seconds.
  **A clock a connection** (`midiClocks`, forgotten when the device
  changes). midir promises its timestamps count from one moment only while
  a connection lives. Core MIDI's are the machine's own clock, the same for
  every port, so on the Mac one `HostClock` for the sitting was right by
  luck; Windows and ALSA start again each time a port is opened, and the
  clock trusts the smallest gap of its last 64 messages — after a reopen,
  every strike was placed where the old connection's count put it, minutes
  in the past, until 64 messages had gone by. The reopening being automatic
  (16d) is what made that reachable without touching the menu. The DAW port
  is a connection of its own and keeps its own clock.
- **The controller is a transport button: the four-corner gesture.** Hold
  the **two lowest and two highest keys**, or the **four corner pads**, and a
  run that is going stops (holding its frame, as `stop` does) while one that
  is not starts from the top — Space's job, where Space works (the trainer,
  no import sheet), from the summary and the steps screen too. Melodics has the
  same gesture; the user asked for it for their Launchkey MK4, on both keys
  and pads, and for every controller. The rule is pure in
  `engine/edge-gesture.ts` and is **written in shapes, never note numbers**,
  because no controller reports its octave or pad bank.
  **The keys shape is two tight pairs whose outer notes are as far apart as
  the keyboard is wide.** Each pair is a **semitone or a whole tone** — the
  outermost keys counting the black one (C C♯), or the outermost *white* keys
  (C D), which is where the user's hand actually landed on the Launchkey:
  C3 D3 and B6 C7, read off the MIDI monitor, refused by the first,
  semitone-only rule. **The pairs alone are not the rule, and were for too
  long**: "two tight pairs at least an octave apart" is exactly what two
  hands moving by step make. Play the Lavoe intro with any legato and bar 4
  holds D4 and F5 while E♭4 and G5 go down — a semitone below, a whole tone
  above — and the run stopped there on every pass and started again four bars
  later, which the user reported as *"when I hit certain keys on the piano at
  the same time it stops and starts the song"*. Reproduced by playing their
  own clip through the rule before anything was changed; no tightening of the
  pairs fixes it. What separates the gesture from music is *where on the
  keyboard* it is: two notes as far apart as the keyboard is wide can only be
  its first and last key, in any octave it is shifted to.
  **So the width is what has to be known, and it is a floor.** It must be one
  keyboards are made in (`KEYBOARD_SIZES` — a 17-semitone grab is no
  keyboard), and at least the width already known (`keySpan`): read off the
  port's name where it carries a key count (`keySpanFromName`, "Launchkey MK4
  49 MIDI Out" → 48) and raised by every keys gesture taken, because a grab
  can be narrower than the keyboard by coincidence and never wider. A grab
  wider than was thought is therefore *taken* and learned from. **The width
  is kept for the sitting and never stored** — a stored figure goes stale the
  day another keyboard turns up under the same port name, and one too wide
  would refuse that keyboard's real corners for ever; relearning costs one
  grab. What is left open is narrow: with a name that says nothing, before
  the first real grab, a coincidence of *exactly* a keyboard's width (two,
  three or four octaves, say) still fires. A keyboard of a size not in the
  list cannot make the gesture until the size is added.
  `EdgeWatcher` is the gesture followed through a sitting — what is held,
  what has been acted on, the width — and `App.vue` only feeds it note-ons
  and note-offs and resets it when the device changes (the held notes lived
  in `App.vue` before and were never cleared on a disconnect).
  **A pad bank** is any four held pads whose lowest and highest are **exactly
  15 apart** — a sixteen-pad bank's first and last notes, which every layout
  puts on two of its corners. The first version listed three layouts (MPC
  4×4, two 2×8s) and the gesture did nothing on the user's Launchkey MK4
  pads: they send 36–51 on channel 10, but Novation's guide draws the grid
  only as a picture, so the layouts were a guess. **The pad notes the user
  pressed were never seen** — if the span-15 rule also fails, ask for the
  MIDI monitor while holding the corner pads before changing it again.
  Holding only what every layout shares cost a little precision — four held
  pads including the bank's two ends fire it, whatever the other two — and
  pads are struck and let go, so four held at once is a grab, not a groove.
  **What else stops it firing mid-song**: all four must land within
  `GESTURE_WINDOW` (1.5s) with nothing else struck in it still held, and the
  pad shape counts only from pads — channel 10 or a pads lesson — because a
  doubled minor triad on the keys *is* the 4×4 shape. It fires once per grab and
  rearms when all four are released; a note struck again counts as released,
  so one lost note-off cannot disarm it for the sitting. The gesture's notes
  are real strikes until the fourth lands, so stopping with it takes their
  wrong-note dots back (`forgetMarksSince`) — otherwise the held frame shows
  three mistakes nobody made. The window was 0.5s first and the user
  reported the gesture "not working"; a two-handed grab that sets one pair
  down before the other can take longer, and since only held notes count the
  width costs nothing. **Every recognised gesture logs a `corners` row in the
  MIDI monitor**, acted on or not, **and a corner-shaped grab that was not
  taken logs why** (`corners not taken · 36 semitones across, this keyboard's
  edge keys are 48 apart`, only for grabs at least as wide as the smallest
  keyboard) — so a failure can be split into "the notes never arrived", "they
  arrived and were not recognised" (read their numbers and channels off the
  rows above, and the reason off the notice), and "recognised, but not where
  Space works" (on home, say). Verified by unit test, by playing all fifteen
  of the user's reference MIDI files through the watcher at several legato
  lengths (no gesture fires in any), and in the app with MIDI faked through
  the Tauri bridge — **not yet on the user's hardware**.
- **The computer keyboard is a piano, and a text field outranks it.**
  `PIANO_KEY_MAP` claims fifteen letters (`a`-`l` on the home row, the black
  keys above) on a **window-wide** listener, and its `preventDefault` swallows
  every one it plays. `typingInto` sends a keystroke aimed at a text input,
  textarea or contenteditable straight to the field. Without it the song-name
  box (since gone, with combining) took Backspace — which is no note — and
  almost nothing else: typing "El Día de Mi Suerte" landed as `" í  Mi r"`,
  reproduced before the fix and gone after it. The import dialog's name
  field had the same fault unnoticed, because its default name is usually
  kept. `onKeyUp` releases only a key that actually played
  (`heldKeys.delete`), so a letter typed into a field sends no note-off.
  Inputs and textareas are also the one exception to the body's
  `user-select: none`, so a field's text can be selected and replaced.
  **Test a field by typing into it** — the combine flow shipped with a check
  that read the auto-filled name and never typed a key.
  **A key still down when the window loses the keyboard is let go**
  (`onWindowBlur`): cmd-tab away with a note held and its key-up goes to the
  other app, so the note stayed lit and the key's next press was taken for a
  repeat and swallowed.
- **A key is let go by whatever pressed it, and lit before the audio is asked
  for.** Two faults with one shape — a key shown down that nothing was
  holding, or up under a finger. The on-screen keyboard released a key on
  every `pointerleave`, pressed or not, so moving the mouse across it **let
  go of notes held on the controller**: the key went dark and its hold ended
  in the scorer (32 keys held, 31 after the mouse crossed one — reproduced).
  `PianoKeyboard` now keeps the keys its own pointer pressed and releases only
  those. And `noteOn` lit the key *after* `await ensureAudio()`: the first
  strike of a sitting waits for the audio to start, so a note let go while it
  waited was lit after its own release and stayed lit. The key is lit first
  now; the sound and the strike still follow the audio.
  **The audio is asked whether it is running on every strike and Start**
  (`ensureAudio`, the external audit of Dec 2026), and started again if it is
  not. It used to be asked until it first ran and then never again (a flag,
  `audioReady`). An audio context can leave "running" by itself — the system
  suspends it — and then its clock stands still, and with it the transport,
  the grading and every scheduled sound: nothing asked for it back, and the
  app sat frozen until it was reloaded. Tried against a real context in
  Chromium, suspended after it had run: with the flag a strike and a Start
  both left it suspended (no `resume` call, the clock at 0.33s for good); now
  the strike resumes it and the clock goes on. **A strike waits for that
  resume**, and should: sent on at once it is graded against a clock that is
  not moving. The cost is one case nobody has seen happen: a resume that
  never settles holds the strikes behind it. Not tried in WKWebView, which
  has a state of its own (`interrupted`) that this does not resume from.
- **Bar tooltips are `data-tip`, never `title`.** WKWebView's native tooltip is not dependable in the titlebar — late, often absent, sometimes a flash — so `BarTooltip.vue` draws them from one delegated listener. A control opts in by carrying the attribute. **Do not leave `title` on the same element**: the platform would draw its own on top, which is the thing being replaced. `data-tip` is a tooltip and not a name, so a glyph-only button still needs its own `aria-label`. Dialogs and the monitor keep plain `title` — they are ordinary page content and behave normally.
- Don't add code for a future milestone "while you're there". If something is unused today, it doesn't belong in the tree.

## Where things stand

**M0–M7 are complete — the plan's whole roadmap.** M6 (Ableton Link) shipped: `src-tauri/src/link.rs` behind the
`link` cargo feature, `useLink.ts`, a chain-icon toggle with a peers badge, and a
follower in `useTrainer` that drives tempo via `Transport.setBpm` and phase via
`Transport.anchorTo`. `docs/ableton-playalong.md` documents it, including the
MIDI-Clock alternative if CMake ever becomes a problem.

**Link alignment is session phase, and only session phase.** Phase comes from
the session's own beat grid, so following it can never put the loop off the
beat. The peer's *transport start* is the tempting alternative — with start/stop
sync it is the one thing Link says about where their loop begins — but
`time_for_is_playing` is the time of an event, not of a beat, so a transport
started off the grid drags our whole loop off it. That was built (Rust reporting
`playing`/`beatsSinceStart`, a follower counting from their downbeat) and
**reverted**: it bought the right bar at the cost of the right beat, which is
the worse trade. Don't rebuild it.

**Start always starts.** A version that armed and waited for the peer's next
transport start also shipped and was reverted — a loop already running never
produces one, so the app sat in the count-in for ever.

What survives from that round is the one thing that was measured rather than
inferred: **`Transport.start` takes a `StartGrid`** so beat 0 is pinned to Link's
grid instead of being yanked onto it a frame later. That yank was up to half a
loop and it ate the count-in it landed in — measured at 1.427s to 2.317s against
a 2.15s bar — and `anchorTo` moved the scheduling window with it, so the skipped
clicks never sounded. `tests/link-sync.test.ts` simulates a session and pins it.

**Build the `AblLink` on join, never at startup, and drop it on leave.** When
two Link sessions meet the longer-running one wins the merge and its timeline —
tempo included — is adopted by everyone else, and Link measures that from the
instance's *construction* (`initXForm` maps construction to ghost time 0;
`Sessions.hpp` prefers the larger ghost time). Held open from app launch, ours
was older than the one inside a DAW opened later, so we won and shoved our seed
tempo of 120 onto the user's running set the moment they enabled the toggle.
`LinkHandle.link` is a `Mutex<Option<AblLink>>` for exactly this reason — don't
"simplify" it back to an eager field.

**Link's quantum is one bar (`linkQuantum`), not the lesson's loop.** Link
carries no loop length, so which bar of a 4-bar Ableton set a 2-bar lesson
starts on is not knowable — but with a one-bar quantum it becomes the player's
to choose, because `gridAtOrAfter` steps by the bar: the count-in occupies the
bar after the press and the run starts the bar after that, so pressing two bars
before the wanted downbeat lands on it. Stepping by the loop instead (the
original) made every candidate start a whole loop apart and therefore all of one
parity, so the other bars of a longer set were unreachable however the press was
timed. Don't put the quantum back to `loopBeats`, and don't add a bars-per-cycle
setting without asking — that was offered and declined in favour of this.

**A snapshot from Rust counts only while Link is on, and leaving lets go of
the grid** (the external audit of Dec 2026). Rust queues a snapshot each time
it polls, and one already on its way when Link was left still said `enabled`:
applied, it put the toggle back on with Link off, and left a grid for the
next Start to be pinned to, in a session nobody was in. A grid is meant to
grow old (`LINK_GRID_TTL`), but its age is read on the audio clock, which
stands at 0 until the first sound of a sitting: before that it never did. So
`useLink` applies a pushed snapshot only
while joined — the join's own answer carries the state, and the next poll is
33ms behind it — and `followLink` drops `linkGrid` on any state that is not
enabled. The two are a pair; neither is enough alone. **A call that fails
leaves the toggle as Rust last said**: a join that throws is `refused`, a
leave that throws leaves Link on, because it is.

**The toggle says when a join was refused, and when nobody else is there**
(handoff 16b, both the user's yes of 23 Dec 2026; `engine/link-status.ts`).
A refused join leaves the toggle off, as before, but with a `!` where the
peer count sits and a tip giving the reason and "Click to try again". A
session on with nobody else in it is `joining` for `ALONE_AFTER_MS` (5s — a
peer on a working network turns up within a second or two) and then
`alone`: the badge's `0` turns amber and the tip names the two usual
causes, Link switched off in Ableton (its control bar's own switch, which it
shows by default — the Settings tab's name was not trusted to a web fetch)
and Local Network access under macOS Privacy & Security. Both states **raise
the toggle's tip by themselves** for nine seconds (`BarTooltip.announce`),
since an explanation nobody points at is never read, and only on home, where
the toggle is: a session left on during a run is never interrupted. The tip
follows its control's text while up, so the moment someone joins it says so.
The amber is `--led1`, the bar's chrome accent and no rating. **Not drawn**:
how a 20px toggle shows either state and where the words live were the
frame's three questions to the designer, unanswered; this is the existing
badge and tooltip, and wants drawing.

The **trainer redesign** has landed across several handoffs. **Handoff 05 (turn
11) is the current design** and supersedes everything before it where they
disagree; 02 (turn 10) still governs anything 05 does not mention, and its own
§§16-29 reverse several of its earlier sections, so read those last. Every
screen has a drawn state: home, both instruments in both orientations, the
monitor, count-in, import, summary and the dropdowns.

Handoff 05 is built: sustained notes end to end (model, importer, scorer,
input, and the bar drawn in all four views), the fourteen instrument hues with
the target/result colour split, the 33px overview strip, and the instrument
switch moved to the home bar. Three deliberate divergences, each argued in the
code where it bites:

- The design's **34px minimum bar** is a scrolling-axis figure. Applied
  verbatim it makes a hold undrawable in the falling views, whose time axis
  has a third of the pixels — yet `11c` and `11f` plainly draw them, against a
  roll where a beat is ~32px rather than our ~16. The falling axis uses a
  structural floor instead (`holdFloor`). **This is the one number here that is
  ours, not the design's** — worth settling with them.
- **§1.5 vs §1.4** on whether a bar may cross the playhead in pads horizontal.
  §1.4 wins; hiding the bar around the crossing would flicker.
- The piano pitch→hue order follows §2.2's *prose* (1st blue, 2nd violet, 3rd
  bronze, 4th teal). The frames disagree with the prose **and with each other**
  — `11e` gives G4 steel and C5 indigo, `11f` gives G4 violet — so they are not
  usable as the source here.

Not built from 05, and worth asking about: `11a` draws the pad-layout panel
with a third `1x8` layout and right-aligned row hints, neither of which the
prose asks for; and the app's home bar still carries the volume and monitor
buttons that `11a` does not draw (which predates this handoff).

Undrawn edge cases — no MIDI device connected, an empty lesson list, a failed
import — are **not designed**; ask before inventing them.

Two things were deliberately not built from handoff 02: the summary's "slow to
84" (§25 drops it) and its "drill snare" action, which would need a drill mode
that does not exist. The app icon's 16px variant is also not generated — §15
asks for hand-tuned geometry there rather than a mechanical downscale, so
`npm run icons` starts at 32px.

### M7 — polish & package (done)

**Timing calibration.** `src/engine/calibration.ts` is the pure half: `tapError`
places a strike against the nearest click on a fixed grid, `summarizeTaps`
reduces a set to a median and a median absolute deviation. Median throughout —
two ragged taps out of sixteen are certain on a first run and must move the
answer by nothing. The spread is reported so a loose set is *called* loose
rather than quietly applied. `useCalibration` runs the click on a plain
interval queued onto the audio clock: no transport, no scorer, so the only
thing measured is the gap between click and strike. **Taps are fed
`rawHitTime`, not `hardwareHitTime`** — applying the offset under test would
report only its residual. `settings.latencyMs` is then subtracted from every
*hardware* strike; a mouse click or a computer key carries no offset, having no
rig to cancel. **The test's click has an output of its own** (`Output`,
`CALIBRATION_LEVEL` in `engine/audio.ts`), which no fader reaches. It went out
through the metronome's bus, and that fader at zero is the only switch the
run's click has — so anyone taking the beat from their DAW ran the tap test
in silence, rings counting and no click (measured at the speakers: nothing
with the fader at zero, the same level as at 90 now).

**Persistence.** Settings, last lesson and per-lesson history already persisted;
M7 added `latencyMs` and, the real gap, **imported clips**. They used to live
for the session, which left `history` holding runs for a lesson that no longer
existed. `src/engine/library.ts` validates what comes back out of the store —
a lesson with no notes does not fail at the store, it fails three screens later
inside the scorer. Invariant 7 still holds: no `localStorage`.

**What is done before the store answers is kept, and nothing is written until
it has** (the external audit of Dec 2026). The store is read once at launch,
and the app is in use before it answers. Each store took that gap one of two
ways, both wrong: a change made in it was thrown away when the saved value
arrived, or it was written at once — over a saved value that had not been read
yet, so a run finished in the first moment left a history of that one run.
Every store now holds its writes until it has loaded, lays what was done
early over what was saved, and saves once: a lesson picked or edited, a clip
imported or deleted, a run finished, a chord named, a setting changed, a song
renamed. Where both have a say the newer wins field by field, and a step's
best is the better of the two. **A setting changed in the gap is saved by the
hydrate itself**, not left to the watcher: on a first launch there is nothing
saved to lay it over, putting it back changes nothing, and a watcher that
sees no change wrote nothing — the choice was gone at the next launch.
`tests/courses-store.test.ts` holds the store's answer back on purpose
(`hold`, `answer`) and logs every write: one test a store that nothing is
written in the gap, and that what was done in it is there afterwards. **A new
store, or a new mutation on one, has to say what it does in that gap**, and
gets a line in those tests. Two had been missed, and are held by
`tests/stores-saved.test.ts` now: a clip deleted in the gap took its runs
out of memory and wrote that at once, and the saved history then came back
over it (`history.forget` waits, and is applied to what was saved); and a
setting moved and moved back in the gap was told from one never touched by
comparing it with its default, so the choice to go back to the default was
lost to the saved value (`settings` keeps which fields were touched).

**Everything read back from the store is checked, not only the lessons.** The
store is a file: an older build wrote it and nothing stops it being edited.
Lessons go through `isUsableLesson` (a note before beat 0, or with a length
that is not one, is not a note); a song's progress and its edits through
`usableProgress` and `usableSongEdits`; run history through `usableHistory` —
an entry that is no number reads as a run of 0%, or makes a lesson's best
`NaN`; chords named by hand through `usableChordOverrides` — a degree outside
1..7 reaches the ribbon as a chord `romanOf` has no numeral for, and that
throws **in the frame loop**; and settings field by field in the store's own
hydrate: the words a setting can be, a key that is a key, fader levels inside
0..1. `JSON.stringify` writes `NaN` as `null`, which is how a bad number
survives a round trip looking like data.

The plan's "streaks, a session log" were **not** built. One strong run at the
lesson's own tempo clears it (`clearsLesson`, 90%), so there is no streak to
keep: the class that counted one was reset on every `play()` and held a number
that was always zero, and is now that plain rule. A session log nothing reads
is dead weight. Say so rather than building either — and if a streak is
wanted, it needs a reason to exist first.

**Focus and motion.** `styles.css` now carries one global `:focus-visible` rule,
because per-component rings meant the dialogs' buttons had none. `useFocusTrap`
keeps Tab inside a modal — `aria-modal` marks the page behind inert for a
screen reader and does *nothing* to the Tab key. **It takes Tab over whole**,
moving to the next control in the order the dialog is written in, rather than
cycling at the ends and leaving the middle to the browser: WebKit skips
buttons on Tab unless the Mac's Keyboard navigation is on, so a dialog of
buttons gave the browser nothing to stop on and Tab went straight out (Option-
Tab, WebKit's Tab-to-everything, is the same Tab here). From the panel, from
nothing, or from behind the scrim, Tab comes in at either end. Every modal
takes focus on open and hands it back on close through `useFocusOnOpen` — the
import and calibration dialogs to their panel, which carries the dialog's
name. **Those two are one shell, `ModalDialog`**: the backdrop, the sheet, its
kicker and ✕, the footer, Escape, a click outside, and both focus
composables. Each dialog carried its own copy of all of it; a new dialog goes
in the shell. (The external audit that drew the shell brought a focus trap of
its own, written against the one before handoff 16; it was not taken.)
Reduced motion is one global `* { animation: none
!important; transition: none !important; }`; don't repeat it per component.
**A segment says whether it is the one chosen**: every button of a segmented
control carries `aria-pressed`, and a menu's either-or rows are
`menuitemradio` with `aria-checked`. Only the `on` class said it before, which
is a colour. (Three had been missed and say it now: the import dialog's
`Pads | Piano`, the device menu's rows, and the monitor's toggle.) **The run summary takes focus too** (handoff 16g, the user's yes
of 23 Dec 2026), on **the button that does what Space did there before
anything had focus**: `RUN AGAIN`, both in the sheet over a plain lesson's lane
and in the results column beside a song's steps. A focused button takes Space
for itself (`spaceIsTransport` leaves a button alone), so that is what keeps
Space starting a run — Space and the button are one action, pressed once.
`RUN AGAIN` **even where `NEXT` is the main button**, the user's answer to the
frame's third question: Space plays the section again. **Only the sheet traps
Tab**: it is a modal over the lane, and the steps and results columns are
plain asides, so nothing there carries `ref="root"`; the steps list is a
focusable `listbox` whose cards are `option`s. Handoff 16g gave the song
picker focus as well (`PLAY` and the suggested section); the picker is gone,
replaced by the steps screen, which takes none on open — Space and ↑ ↓ work
from anywhere on it. The ring is the app's one focus rule, shown as
`:focus-visible` decides (after a key, not after a click); how focus looks on
these buttons was asked (question 1) and not answered. **Escape on a plain
lesson's summary is left as it was** — whether it closes it like `✕ LESSONS`
was question 2, also not answered; on a song's results it already goes back
one level (turn 14).

**Packaging.** `docs/packaging.md` is the reference. Signing credentials come
from environment/secrets only, never a checked-in file, and the release workflow
completes without them by producing unsigned artefacts. `src-tauri/Info.plist`
is merged automatically by tauri-bundler and carries
`NSLocalNetworkUsageDescription` — from macOS 15, Link without it is denied the
LAN silently, which looks exactly like Link being broken.

The app is **Melodable** everywhere now — `productName`, the window title, the
page title, the npm package, and the MIDI client name other apps see in their
port lists. The bundle identifier is `io.github.gabrielom.melodable`, changed
once from the `com.local.rhythmtrainer` placeholder while the only data at risk
was the author's. **Don't change it again without a migration**: it decides
where the Tauri store lives, so a new one reads as a fresh install — settings,
calibration, history and imported clips all gone. `build_plan.html` still says
"Rhythm Trainer" and is left alone, being the original spec rather than a live
document.

**The calibration dialog is not in any design handoff.** It is built in the
dialogs' existing language rather than inventing one, and wants drawing.

- Don't reintroduce automatic tempo changes; tempo stays hand-set on the bar.

### The external audit of December 2026

The user had another model audit `main` (`9355e71`) for technical debt and
hand back a patch, and asked for it as a pull request **on top of** the three
then open (6, 7 and 8), which it had not seen. It was ported by hand, an area
a commit, so any one of them can be reverted alone: the engine's repeats said
once, the trainer's run loop, saved data, the importer, the two bridges, the
interface. The entries that record what changed are marked "the external
audit": every repeat of a run spawned, `park()` clearing all of a run, nothing
saved before the store answers, the parser keeping to each chunk, the listener
up before the port, a Link snapshot counting only while joined, the dialogs'
one shell, the menus' one surface.

**What was not taken, and why** — so nobody "finishes" it: its focus trap
(written against the trap handoff 16 replaced); its sharing of the summary's
scrim and sheet with the section picker (the picker is gone); and everything
it did to combining lessons into songs (combining is gone).

**What it proved, and how**: 208 screens drawn before and after are identical
to the pixel (both themes, 1280×780 and 1050×620 at 1.25: home, edit mode,
every menu open and hovered, both dialogs, all four views, the page both
ways, the steps screen, LISTEN and NOTE BY NOTE, a run counted in, running,
held and finished for a lesson, a song step and a pads lesson). Seventy-five
checks of behaviour were run on both builds; seventy agree, and the five that
differ are the fixes — the three runs across a gap, and the strip clean on
coming back to a lesson. **None of it was run in Tauri, on a controller or
against a Link session**: the bridges were tested against a faked Tauri API,
and that is the part to try first on the Mac.

**The finished port was then reviewed, area by area, each finding checked by
a second reader.** It found one thing the port had made worse: the second
charge for a note played with the window covered. And two it had not: tests
that passed whether or not the rule they were named for was there (a second
run's repeat count, what `park()` clears, a store writing in the gap, a track
shorter than it says) — each now fails with its rule taken out, tried one
rule at a time — and a setting changed on a first launch that was never
saved, the same before the audit. **One of the audit's own changes was
undone**: the `ready` promise it gave two stores, which only tests read, is
gone. **One was undone and then put back, on evidence**: asking the audio
engine on every strike (`ensureAudio`) reads as the removal of a flag
nothing read, and its review flagged it as a change in behaviour nobody had
stated — a strike made to wait on a resume. The flag went back in; then the
second reader tried both against a real audio context, and the audit's
version is the only one that brings suspended audio back (its entry is with
the keys', above). A finding is a question until it has been tried.

### The review of `main` after PRs 6 to 9, 24 December 2026

The four were each reviewed alone and then merged within a day; the user
asked for the review of them **together**, on `main` at `36d4c4e`. Ten areas
were laid out. Six were read by reviewers, each in its own copy of the tree
(the merge seams, the run loop, saved data, the screens' wiring, the two
bridges, and the app driven in a browser); components, leftovers and the
docs were read after them, in turn. The notation renderers were checked
where the merges met and by drawing them, not read line by line, and the
printed-page layout was left to the work then going on in it; both were read
the day after (below). Every finding
was tried again before anything was changed, and every fix has a test that
fails with the fix taken out, where a test can see it at all.

**What it found is in the entries it changed**, each marked by what was
shown: the results column's tally bar and hairline, `AUTO` on a built-in's
key, the results' tempo, LISTEN after a covered window, a loop region's
strikes in one, a clip deleted and a setting moved back before the store
answers, the MIDI bridge doing one thing at a time, a clock a connection,
the notices' dot, and the overlays kept on their stage. Most of them sit
where two of the four met: the steps screen (7) beside the VIEW menu (6),
the device's own reopening (8) under the bridges' one listener (9), a
deleted clip (8) in the stores' gap (9).

**Tests that could not fail.** `link-sync.test.ts` pins the arithmetic of
following a session on its own copy of the decision, so it passes whatever
the trainer's follower does; `tests/trainer-link.test.ts` drives the real
one. Nothing made the Link toggle say `alone` in a test: the timer could be
taken out with every test passing (`tests/link-alone.test.ts`). Of 111
small changes made to the code of the four PRs, 30 went unnoticed by the
tests; 17 are noticed now, and the eight that were rules of the printed
page's layout are too, since PR 10. **Left, and why**: what
`park()` clears on the strip and the gate on a miss's flash, which only a
canvas shows; `App.vue`'s wiring of a delete to the history and the chords,
since no test mounts the app; three that change nothing a player could
meet; and one in code since taken out.

**Asked of the user, and answered on 25 December 2026.** A run that clears a
plain lesson shows its summary, and leaving that moves the library on: it
used to show only a toast, clearing having moved the library on first. A
song's card has no tempo to edit: its field set all nineteen steps to one,
over the song file's own ladder from 80 to 198. The monitor stays up at the
window's floor, where the results and the steps leave the stage 102px. And
the three notation views were to be read once the page's spacing was in,
which is the next paragraph.

**The notation views, read line by line** (`SheetStaff`, `PageView`,
`LearnSheet`, with the score and the helpers under them). Every piece there
is was also drawn with each mark's outline kept, and every two marks that
met were counted by kind — 39 different scores, 64,000 marks — because a
reader sees a fault and a count says whether it is one bar or all of them.
What it found is in the entries it changed: a note held over a line break
missing from the page, the edge of the line above's last note left at the
start of a line, chord stems measured from the wrong end of the chord, a
played chord written as two voices, and the small ones (rests, dots, flags,
ledgers, rings, the chord strip's clicks). **Met and left, on purpose**: a
note is drawn where its beat is, so in a fast passage an accidental or a
stepped-aside head still runs into the note before it, a tie crosses the
other voice's notes, and one hand's rests meet the other's notes in the gap
between the staves.

**How a review of this size is run here**: reviewers in parallel use a
whole usage window in minutes and return nothing if cut off. What worked
was a reviewer an area, each writing its notes to a file as it went, a few
at a time; then one reader, in turn, trying each finding and fixing it.

### The intermittent input delay: closed

There was an M8 here, parked as a troubleshooting milestone: *"there is once
again a delay when I am playing the notes, sometimes it happens. sometimes
not."* The user reports it has stopped happening, and asked for it to be
dropped. **Don't reopen it speculatively, and don't "fix" it in passing.**

Two findings from that round are still worth keeping, because they are
measurements rather than guesses:

- **The render loop is not a plausible cause.** Measured with a worker posting
  messages into the running app at an irregular cadence — the same shape of
  arrival a MIDI event has. It waits 2-4ms at p99 to be picked up, in all four
  views, and no frame exceeded 32ms.
- An earlier round was "fixed" by cutting per-frame canvas cost and the delay
  went. Given the measurement above, that is **unexplained, not a precedent.**

If it ever returns: start with data, not with a fix. A whole commit of
plausible-sounding changes was written and reverted for exactly that reason.
Log every incoming message's kind and its arrival gap (`audio.now` minus the
midir timestamp mapped through `HostClock`) while it is happening, and ask
first whether it is the *sound* arriving late or the flash and the grade — the
two have different causes. `midir`'s `Ignore::All` filters only sysex, clock and
active sensing, so continuous aftertouch shares the queue with note-ons; if that
turns out to matter, thin the stream — **do not drop those messages, the user
wants aftertouch.**
