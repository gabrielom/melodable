/**
 * Core data models. These are deliberately framework-agnostic: the engine
 * (transport, scoring, the score for the staff, lesson import) must not import
 * Vue. Pads and Piano differ only in a renderer and a pitch -> position mapping.
 */

export type InstrumentType = "pads" | "piano";

/** A single note the player must hit. `time` is in beats from the loop start. */
export interface NoteEvent {
  time: number; // beats (quarter note = 1.0)
  pitch: number; // MIDI note number (0-127)
  /**
   * How long the note is written to be held, in beats.
   *
   * Absent or below `HOLD_MIN_BEATS` means an instant note — an onset to hit
   * and nothing more, which is every note the app had before sustain existed.
   * Above it the note is *held*: the release is judged too, and the lane draws
   * a bar from the head showing how much of the written length you covered.
   */
  duration?: number;
  /**
   * The hand that plays it, when the clip said so — a file that kept its
   * hands on separate tracks or channels. Absent, `handsOf` reads the hand
   * off the music. It decides the staff the note is written on and which of
   * a song part's one-hand steps plays it.
   */
  hand?: "R" | "L";
}

/**
 * Shortest written length that is worth aiming a release at. Below this a
 * note is an ornament rather than a hold: there is nothing to sustain, and
 * the bar would be a smudge on the head rather than a duration.
 *
 * A dotted eighth, chosen so it clears the design's 34px minimum bar at the
 * five-bar zoom in the horizontal views (44px at the standard width, 40px at
 * the window floor). The vertical views have far less room on the time axis,
 * so there a hold has to be a half note or longer before the bar is drawn —
 * that is the 34px rule biting, not this one.
 */
export const HOLD_MIN_BEATS = 0.75;

/** How much of a note's written length the player actually covered. */
export type HoldResult = "held" | "short" | "dropped";

/**
 * Where the sustain bands sit, as a fraction of the written length.
 *
 * The design proposes these pending feel-testing on real hardware, which is
 * exactly why they are two named numbers rather than literals in a branch.
 */
export const HOLD_WINDOWS = { held: 0.85, short: 0.5 } as const;

export interface Lesson {
  id: string;
  name: string;
  instrument: InstrumentType;
  /** The lesson's own tempo: where a run starts, and what a pass is judged at. */
  bpm: number;
  bars: number; // pattern length in bars
  beatsPerBar: number; // e.g. 4
  /**
   * How many times the pattern plays in one run. A lesson is a finite piece
   * of music, not an endless loop — it ends, and you are scored on the whole
   * run. Omitted for imported clips, where `lessonRepeats` derives a count
   * that lands the run near the target length.
   */
  repeats?: number;
  notes: NoteEvent[];
  source: "builtin" | "midi-import";
  hint?: string;
  /**
   * The key, as fifths (-7..7), when the player has set one in edit mode.
   * Absent means it is read off the notes (`keySignatureFor`), which is right
   * nearly always — this is for the clip that uses only part of its scale.
   * Read it through `authoredKey`, which checks it.
   */
  key?: number;
  /**
   * The one way this lesson is played, when it is an exercise rather than a
   * piece: a hand, the other being played back by the app and drawn greyed
   * (handoff 15's one-hand step), or both together with no one-hand steps
   * offered. Absent, a piano part with notes in both hands is learned right
   * hand, left hand, then both. Only a song file sets it
   * (`engine/song-file.ts`); a clip never does. Read through `stepHandsFor`.
   */
  hand?: "R" | "L" | "BOTH";
  /**
   * The grid its notes are put on (one of `GRIDS`), when the lesson is a
   * stretch of a longer piece that was already read whole. A song file's
   * sections carry their file's grid: a bar or two of a played clip, read on
   * its own, can be called crotchets and lose its offbeats. Absent,
   * `lessonTargets` finds one from the notes (`gridFor`), as for any clip.
   */
  grid?: number;
}

/** Raw MIDI event coming up from Rust via the `midi://message` event. */
export interface MidiMessage {
  kind: "noteon" | "noteoff" | "cc" | "other";
  note: number;
  velocity: number;
  channel: number;
  /** The raw status byte — what names a message `kind` calls "other". */
  status: number;
  /** The port the player chose, or the controller's DAW port beside it. */
  port: "main" | "daw";
  /** midir's monotonic timestamp. Grade against this, not Date.now(). */
  timestampMicros: number;
}

/**
 * A snapshot of the Ableton Link session, pushed up from Rust as
 * `link://state`. Mirrors `LinkState` in `src-tauri/src/link.rs`.
 */
export interface LinkState {
  /** False when Link is switched off, or this build has no Link support. */
  enabled: boolean;
  /** False when the app was built without the `link` cargo feature. */
  available: boolean;
  tempo: number;
  /** Position within the current quantum, in beats — the quantum is one bar. */
  phase: number;
  /** Other participants on the network (Ableton counts as one). */
  peers: number;
  /** Link's clock reading for this snapshot. Map it onto the audio clock via
   *  `HostClock` before using it — never apply it at delivery time. */
  clockMicros: number;
}

/**
 * How a hit is graded. The loose band splits by *direction*: rushing and
 * dragging are different mistakes and want different fixes, so they get
 * different colours rather than sharing one amber.
 */
export type Rating = "perfect" | "great" | "early" | "late" | "miss";

/**
 * Timing windows in seconds, measured as |hit - target|. `loose` is the
 * outer band that `classify` splits into `early` / `late` by sign.
 */
export const TIMING_WINDOWS = { perfect: 0.032, great: 0.06, loose: 0.1 } as const;

/**
 * How near a target a strike has to land to count as an *attempt* at it.
 *
 * Wider than `loose`, and it exists to stop one sloppy strike being charged
 * twice. A note struck 150ms late is outside every grading window, so it earns
 * nothing — and the note it was aimed at will be swept as a miss a moment
 * later, which is the charge. Calling the strike a wrong note as well would
 * bill the same mistake to two different accounts.
 *
 * So beyond this, a strike is a wrong note; inside it, the strike is silent
 * and the note's own miss speaks for it. 250ms is a long time in rhythm — two
 * and a half loose windows — which is what "completely out of time" means.
 */
export const WRONG_GRACE = 0.25;

/**
 * The tempo range the app accepts, everywhere it accepts one.
 *
 * **One range, because there were two.** The transport readout clamped to
 * 50-160 while the import dialog offered 40-240, so a clip could enter the
 * library at a tempo the bar could not express: the imported Lavoe montuno is
 * 200 BPM, displayed correctly because the lesson sets it directly, and the
 * first touch of the readout — a drag, an arrow key, a typed number — snapped
 * it to 160 with no way back up. The ceiling has to cover anything the
 * importer will take, or importing is a one-way door.
 *
 * The built-in lessons run 70-98, which is why 160 was never felt.
 */
export const TEMPO_MIN = 40;
export const TEMPO_MAX = 240;

/**
 * A tempo as the bar shows it: to a tenth of a BPM.
 *
 * It is also the tempo a run is **judged to have been played at**
 * (`qualifies`), for the reason a pass is judged on the percentage shown: the
 * screen must not argue with itself. Ableton Link sends tempo as a whole
 * number of microseconds a beat, so Live at 78 BPM reaches every peer as
 * 77.99998. The bar read 78.0, the run was compared at 77.99998, and a clean
 * run at the lesson's own tempo did not clear it — at any tempo that does not
 * divide sixty million, which is most of them.
 */
export function shownTempo(bpm: number): number {
  return Math.round(bpm * 10) / 10;
}

/**
 * Score weight per rating. `early` and `late` carry what the old single loose
 * band did, so splitting it changes no accuracy maths.
 */
export const RATING_SCORE: Record<Rating, number> = {
  perfect: 100,
  great: 75,
  early: 40,
  late: 40,
  miss: 0,
};

/**
 * Timing colour language. Lives in `engine/theme.ts` now that there are two
 * palettes — a rating's colour depends on the active theme, so renderers read
 * `PALETTE[theme].rating[r]` rather than a single fixed map.
 */
export type { Theme } from "@/engine/theme";
