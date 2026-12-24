/**
 * Shared contract between the trainer and its renderers: the pad lanes, the
 * piano roll and the staff.
 *
 * "One engine, two views" (invariant 4): the views differ only in a renderer
 * and a pitch→position mapping. Every renderer takes the same frame — a
 * snapshot of the transport clock and the scorer's live instances — and each
 * reads the fields relevant to its layout (`padLanes` for pads,
 * `lowNote`/`highNote` for the roll, `staves` and `score` for the staff).
 * The trainer builds one frame per rAF tick and hands it to whichever
 * renderer the lesson and the view mode ask for.
 */

import type { NoteInstance, TargetNote } from "@/engine/scoring";
import type { RegionSource } from "@/engine/loop-region";
import type { Rating } from "@/engine/types";
import type { Score } from "@/engine/score";
import type { Spelling } from "@/engine/notation";
import type { Palette, Theme } from "@/engine/theme";
import type { InstrumentType } from "@/engine/types";
import type { WrongMark } from "@/views/lane-geometry";
import type { Chord } from "@/engine/harmony";
import type { StaffPlan } from "@/engine/hands";
import type { ColourMode, LaneOrientation, NoteLabel, PadLayout } from "@/stores/settings";

export interface LaneFrame {
  /** Audio-clock now, seconds. */
  now: number;
  secPerBeat: number;
  playing: boolean;
  countIn: boolean;
  /** Beats elapsed within the count-in. */
  countInBeat: number;
  countInBeats: number;
  instances: readonly NoteInstance[];
  reducedMotion: boolean;

  /** Active palette. Canvas can't read CSS custom properties, so it's passed. */
  palette: Palette;
  /** Drives the corner radii, which differ between the two themes. */
  theme: Theme;

  /** Absolute beat at `now` — the anchor the tempo grid is ruled from. */
  absBeat: number;
  /** Beats per bar — sets the downbeat spacing of the tempo grid. */
  beatsPerBar: number;
  /** Shown under the count-in rings. */
  lessonName: string;

  /** Notes fall top-to-bottom, or scroll right-to-left onto a playhead. */
  orientation: LaneOrientation;

  /**
   * How much colour the staff carries. Sheet only — the falling views always
   * pass `all`, since a lane stack with its hues removed has nothing left to
   * tell one lane from another.
   */
  colourMode: ColourMode;
  /** Bars whose chord was named by hand: loop bar index -> scale degree. */
  chordOverrides: Readonly<Record<number, number>>;

  /**
   * The key the lesson is read in, as its place on the circle of fifths: the
   * staff's signature, and what the roll's degrees and the chord ribbon are
   * counted from.
   */
  keyFifths: number;

  /**
   * Piano roll: how each note of the pattern on the lane is written — its
   * letter and its alteration, read off the music (`spellNotes`) — by
   * `NoteInstance.index`. What the roll's labels name a note by, so a note
   * the staff writes as E♭ is `Eb` and `3b` here too and never `D#`. Null
   * for pads, which have no names, and for the sheet, whose `score` carries
   * the same answer head by head.
   */
  spelt: readonly Spelling[] | null;

  /**
   * Name each note by its letter, or by its degree in the key (handoff 11 §1).
   * Only the *labelling* changes: colour, geometry, the grid and every timing
   * rule are the same run either way.
   */
  labelMode: NoteLabel;

  /**
   * One chord per bar of the loop, derived from the lesson's own notes; null
   * where a bar has none. Empty when there is no harmony to show — the ribbon
   * hides rather than drawing a row of empty blocks (handoff 11 §1.5).
   */
  chords: readonly (Chord | null)[];

  /**
   * Strikes that hit nothing, this run's. Each is a dot left in the timeline
   * where it was struck, on the row of what was actually played, scrolling
   * away with the music — so a lane the view cannot show has nowhere to put
   * one, and the pad lanes and the roll simply do not draw it. Sheet always
   * can: notation has a place for every pitch.
   */
  wrongMarks: readonly WrongMark[];

  /**
   * Which of the two views this is. The renderer knows already, but the shared
   * colour rule doesn't — pads and piano take the same hue list in a different
   * order, so `noteInk` has to be told which.
   */
  instrument: InstrumentType;

  /**
   * The lanes this lesson uses, in the order that assigns hues: pad indices
   * left-to-right, or the piano's distinct pitches low-to-high. A lane's
   * *position* in this list picks its colour — not its pad number or its
   * pitch — so a lane keeps the same hue from one lesson to the next.
   *
   * Separate from `padLanes` because that also decides which columns exist,
   * a job the piano gives to `lowNote`/`highNote` instead.
   */
  hueOrder: number[];

  /**
   * Sheet: the staves the lesson is written on (`staffPlan`) — two for music
   * played with both hands, one otherwise. A note goes on its hand's staff
   * (`NoteInstance.hand`, see `staffOf`).
   *
   * The lesson's answer, passed in rather than worked out from what is on
   * screen: a note must never change staff, nor a staff its clef, as the
   * music scrolls.
   */
  staves: StaffPlan;

  /** Pads: pad indices in use, left-to-right. */
  padLanes: number[];
  /** Pads: the controller arrangement, for the mini grid in the gutter. */
  padLayout: PadLayout;

  /** Piano: visible key range (inclusive), lane === MIDI pitch. */
  lowNote: number;
  highNote: number;

  /**
   * Sheet: the pattern written out as a score (`buildScore`) — its chords,
   * ties, beams, rests, dots and accidentals — or null in the falling views,
   * which have no use for one.
   *
   * Worked out from the whole pattern and passed in, never read off
   * `instances`: what a note is written as depends on its bar, its voice and
   * its neighbours, and those are not all on screen. Each head names the note
   * of the pattern it stands for, which is how the renderer finds the
   * instance that inks it (`NoteInstance.index`) — so the score must be the
   * score **of the pattern the instances were spawned from**.
   */
  score: Score | null;
  /**
   * Sheet: how many times the pattern plays — `Infinity` while looping. The
   * score is drawn for these passes only, never into the count-in before the
   * run or past its end.
   */
  passes: number;

  /** The page view's own half of the frame; null in every other view. */
  page?: PageFrame | null;
  /**
   * The learn view's half (turn 14): present only on a song's steps screen,
   * where the step is written out once and nothing is graded. A renderer that
   * gets one draws the step still, not the lane.
   */
  learn?: LearnFrame | null;
}

/**
 * The step written out once, beside the column of steps, and what moves over
 * it: LISTEN's playhead, or the notes NOTE BY NOTE waits for (turn 14 of the
 * design canvas, 14a and 14c). One time round the step's own pattern, which
 * is what the run plays `repeats` times.
 */
export interface LearnFrame {
  /** The pattern written out (`buildScore`), for the staff; null in the roll. */
  score: Score | null;
  /** The pattern's notes — the score's heads name them by index. */
  targets: readonly TargetNote[];
  /** The pattern's length in beats. */
  beats: number;
  /** How many times a run plays it: the ×N by its end repeat. */
  repeats: number;
  /** Where the playhead stands, in beats of the pattern: LISTEN's, or the onset NOTE BY NOTE waits on. */
  playhead: number | null;
  /** The notes NOTE BY NOTE waits for, by their places in `targets`; null when it is off. */
  waiting: readonly number[] | null;
  /** What the DOM lays over the canvas, in CSS pixels: the captions above, the tools below. */
  top: number;
  bottom: number;
  /**
   * Set as printed (turn 13): the step written out in PAGE while the page's
   * spacing is `AS PRINTED`, as the run's pages will be. Otherwise by time —
   * and always by time in SHEET, which cannot be printed yet, and in the
   * roll, which has nothing to print.
   */
  printed: boolean;
}

/**
 * What the page view needs beyond what every renderer gets (turn 12 of the
 * design). A page is the **whole run** written out, so it is drawn from the
 * lesson's own pattern and the run's own passes — never a loop region's,
 * which the trainer plays as a pattern of its own and which a page shows only
 * as a tinted stretch of the music it belongs to.
 */
export interface PageFrame {
  /** The lesson's own pattern, written out once (`buildScore`). */
  score: Score;
  /** The pattern's notes, which the score's heads name by index. */
  targets: readonly TargetNote[];
  /** How many times the pattern plays in a run. */
  passes: number;
  /** The playhead in the run's own beats: at 0 before the run starts. */
  runBeat: number;
  /**
   * The run's ratings by `pass:index` in the lesson's pattern — the overview
   * strip's own map. Empty while parked, which previews what is to come.
   */
  ratings: ReadonlyMap<string, Rating>;
  /**
   * While a loop region is the pattern on the lane: where it lies in the run,
   * and the source of each of its notes, so the notes on the page can be
   * inked from the time round being played.
   */
  loop: { from: number; to: number; sources: readonly RegionSource[] } | null;
  /** The region the strip is showing, tinted on the page; null without LOOP. */
  tint: { from: number; to: number } | null;
  /** The lesson's name, set over the first page and along the top of the rest. */
  title: string;
  /**
   * Spaced as printed (turn 13), each note given the room an engraver gives
   * it and the playhead keeping pace with the notes; otherwise by time, a
   * beat the same width all along a line, as on the scrolling staff.
   */
  printed: boolean;
}

/**
 * The slice of the timeline a renderer has on screen, measured in beats either
 * side of the playhead. Tempo-independent: the lane scrolls at a fixed number
 * of pixels per beat, so this depends only on the canvas size and layout.
 */
export interface VisibleWindow {
  /** Beats of already-played timeline still visible behind the playhead. */
  behind: number;
  /** Beats of upcoming timeline visible ahead of the playhead. */
  ahead: number;
}

export interface LaneRenderer {
  /** Match the backing store to the element's CSS size. */
  resize(): void;
  draw(frame: LaneFrame): void;
  /**
   * The window `draw` last used. The overview strip draws this as a viewport
   * rectangle, so what sits inside the rectangle is exactly what is on screen
   * below. Recorded during the draw rather than recomputed, so the two can
   * never disagree about the geometry.
   */
  visibleBeats(): VisibleWindow;
  /**
   * The loop bar of the chord block under a point, or null.
   *
   * Recorded by the last paint, like `visibleBeats`: the ribbon scrolls, so
   * geometry worked out a second time from a clock that has moved on would
   * name the wrong bar. Null in a view drawing no ribbon.
   */
  ribbonBarAt(x: number, y: number): number | null;
  /**
   * The slice of the run on screen, for the strip's rectangle, where it is
   * not `visibleBeats` — the page view, which shows two pages of the run while
   * a loop region needs instances only for the time round being played.
   * Measured from the playhead the strip is given, like `visibleBeats`.
   */
  overviewView?(): VisibleWindow;
  /**
   * Scroll a learn view that is longer than its pane, by a wheel's deltas in
   * CSS pixels. Only the renderers that draw one have it.
   */
  scrollLearn?(dx: number, dy: number): void;
}
