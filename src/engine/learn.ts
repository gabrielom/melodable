/**
 * The learn view (turn 14 of the design canvas, 14a and 14c): a song's step
 * written out once, beside the column of steps, to be listened to and played
 * through note by note before a run. Nothing here is graded — it is what the
 * player does before Start, and none of it reaches the scorer.
 *
 * Pure, like the rest of `engine/`: which notes NOTE BY NOTE waits for and in
 * what order, which keys are sounding while LISTEN plays, and how the step is
 * set on its pane. What only drawing can measure — a line's header, where its
 * barlines stand — is handed in by the renderer, as for the page view.
 */

import { LINE_END_BARLINE_W, LINE_START_INSET, justify, setLines, type LineSet } from "./page-layout";
import type { TargetNote } from "./scoring";

const EPS = 1e-6;

// ------------------------------------------------------------ note by note

/** Notes struck together: what NOTE BY NOTE waits for, one at a time. */
export interface Onset {
  /** The beat of the pattern they are struck on. */
  beat: number;
  /** The keys, low to high, each once. */
  lanes: number[];
  /** Their places in the target list — which noteheads the staff rings. */
  notes: number[];
}

/**
 * The pattern's onsets, in order: every note the player is asked for, grouped
 * by the beat it is struck on. The other hand of a one-hand step is the app's
 * to play, so it is never waited for.
 */
export function onsetsOf(targets: readonly TargetNote[]): Onset[] {
  const order = targets
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => !t.accompaniment)
    .sort((a, b) => a.t.beat - b.t.beat || a.t.lane - b.t.lane);
  const out: Onset[] = [];
  for (const { t, i } of order) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.beat - t.beat) < EPS) {
      if (!last.lanes.includes(t.lane)) last.lanes.push(t.lane);
      last.notes.push(i);
    } else {
      out.push({ beat: t.beat, lanes: [t.lane], notes: [i] });
    }
  }
  return out;
}

/**
 * NOTE BY NOTE: the next onset is ringed and waited for; striking every key
 * of it moves on, in any order, and a key that is not in it only lights — the
 * ring waits. After the last onset it starts again from the first, since a
 * run plays the pattern round and round.
 */
export class NoteByNote {
  private at = 0;
  private struck = new Set<number>();

  constructor(readonly onsets: readonly Onset[]) {}

  /** The onset being waited for, or null for a step with nothing to play. */
  get current(): Onset | null {
    return this.onsets[this.at] ?? null;
  }

  /** Its place, counted from 0. */
  get index(): number {
    return this.at;
  }

  /** Take a strike; true when it completed the onset and the ring moved on. */
  strike(lane: number): boolean {
    const now = this.current;
    if (!now || !now.lanes.includes(lane)) return false;
    this.struck.add(lane);
    if (!now.lanes.every((l) => this.struck.has(l))) return false;
    this.at = (this.at + 1) % this.onsets.length;
    this.struck.clear();
    return true;
  }

  /** Back to the first onset. */
  reset(): void {
    this.at = 0;
    this.struck.clear();
  }
}

// ------------------------------------------------------------------ listen

/**
 * A key stays lit for at least this long, in beats, while LISTEN plays it:
 * a staccato note written as a sixteenth would otherwise flash too briefly to
 * see which key it was.
 */
export const LIT_MIN_BEATS = 0.25;
/** And goes dark this much before its note's end, so a repeated key blinks between strikes. */
export const LIT_GAP_BEATS = 0.06;

/** The keys sounding at a beat while LISTEN plays the pattern: both hands. */
export function soundingAt(targets: readonly TargetNote[], beat: number): number[] {
  const out: number[] = [];
  for (const t of targets) {
    const end = t.beat + Math.max(t.written, LIT_MIN_BEATS) - LIT_GAP_BEATS;
    if (beat >= t.beat - EPS && beat < end && !out.includes(t.lane)) out.push(t.lane);
  }
  return out.sort((a, b) => a - b);
}

// ------------------------------------------------------------------ layout

/**
 * The sizes a step is written at, staff units to the screen's pixels. Large
 * where the whole step fits the pane at that size — a bar or two, read from
 * across the room — and the scrolling sheet's own size otherwise, the pane
 * then scrolling down the lines (the design's 1.3 and 1).
 */
export const LEARN_SCALES = [1.3, 1] as const;

/**
 * The smallest size a step is ever written at. Below the sheet's own size
 * only where a pane is too narrow for one bar at its natural spacing — the
 * results column and the steps column both up at the window's floor leave the
 * music under 300 pixels — and never so small that a head stops reading.
 */
export const LEARN_MIN_SCALE = 0.5;

/**
 * The most a beat is given when a step is one line, in staff units. A bar
 * stretched across a wide pane reads as four notes lost in white space, so
 * past this the line keeps its spacing and stands centred.
 */
export const LEARN_MAX_BEAT = 200;

export interface LearnLine extends LineSet {
  /** How far in from the left of the room the line starts: a line that stopped at `LEARN_MAX_BEAT` is centred. */
  indent: number;
}

/**
 * A step's lines: up to four bars each at the scrolling sheet's own spacing,
 * as a page sets them (`setLines`) — and a step that is one line long is
 * justified across the whole room rather than left ragged at a quarter of
 * it, up to `LEARN_MAX_BEAT` a beat, and centred past that.
 */
export function learnLines(
  o: Parameters<typeof setLines>[0] & { contentW: number; maxBeat?: number },
): LearnLine[] {
  const set = setLines(o);
  if (set.length !== 1) return set.map((l) => ({ ...l, indent: 0 }));
  const l = set[0];
  // The room `setLines` sets a line in: the width, less the header and half
  // the closing barline.
  const room = o.contentW - LINE_END_BARLINE_W / 2 - (l.header - LINE_START_INSET);
  const beats = l.bars * o.beatsPerBar;
  const leads = (px: number) => o.leads(l.firstBar, l.bars, px);
  const full = justify(beats, room, leads, l.beatPx);
  const max = o.maxBeat ?? LEARN_MAX_BEAT;
  if (full <= max) return [{ ...l, beatPx: full, ragged: false, indent: 0 }];
  const { start, end } = leads(max);
  const used = start + beats * max - end;
  return [{ ...l, beatPx: max, ragged: false, indent: Math.max(0, (room - used) / 2) }];
}

/**
 * Whether a setting closes any line up tighter than its natural spacing,
 * which `setLines` only does to a bar wider than the whole line on its own.
 */
export function squeezed(lines: readonly LineSet[], natural: number): boolean {
  return lines.some((l) => l.beatPx < natural - EPS);
}

/**
 * Which size a step is written at: the first of `LEARN_SCALES` at which all
 * of it fits the pane's height with no bar closed up, or else the smallest,
 * scrolling. Where even the smallest closes a bar up — a pane narrower than
 * one bar at its natural spacing — the largest size under it that does not,
 * down to `LEARN_MIN_SCALE`: a bar written smaller reads, a bar crushed into
 * a third of its width does not.
 *
 * `heightAt` is the step's height in staff units when set for a size, and
 * `squeezedAt` whether that setting closes a bar up.
 */
export function learnScale(o: {
  heightAt: (scale: number) => number;
  squeezedAt: (scale: number) => boolean;
  room: number;
}): { scale: number; scrolls: boolean } {
  const fits = (scale: number) => o.heightAt(scale) * scale <= o.room + EPS;
  for (const scale of LEARN_SCALES) {
    if (!o.squeezedAt(scale) && fits(scale)) return { scale, scrolls: false };
  }
  let scale: number = LEARN_SCALES[LEARN_SCALES.length - 1];
  if (o.squeezedAt(scale)) {
    let lo = LEARN_MIN_SCALE;
    let hi = scale;
    if (!o.squeezedAt(lo)) {
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (o.squeezedAt(mid)) hi = mid;
        else lo = mid;
      }
    }
    scale = lo;
  }
  return { scale, scrolls: !fits(scale) };
}

/**
 * How a still roll page spaces the pattern along its time axis: spread over
 * the room, but never closer than the scrolling roll's own zoom — past that
 * the page scrolls instead — and never wider than `max` a beat, past which
 * it stands centred. Returns pixels a beat, where the first beat starts, and
 * the length of the whole pattern.
 */
export function stillSpacing(
  room: number,
  beats: number,
  natural: number,
  max: number,
): { beatPx: number; offset: number; length: number } {
  const fit = room / Math.max(EPS, beats);
  const beatPx = Math.max(natural, Math.min(max, fit));
  const length = beats * beatPx;
  return { beatPx, offset: Math.max(0, (room - length) / 2), length };
}

/**
 * Where to scroll so the stretch `[from, to)` is in view, moving as little as
 * possible: the current line while LISTEN plays or NOTE BY NOTE waits.
 */
export function scrollToShow(scroll: number, view: number, from: number, to: number, max: number): number {
  let s = scroll;
  if (to - from >= view) s = from;
  else if (from < s) s = from;
  else if (to > s + view) s = to - view;
  return Math.max(0, Math.min(max, s));
}
