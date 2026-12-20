/**
 * Which hand plays which note — what the sheet's two staves and a song part's
 * one-hand steps are both made of.
 *
 * Each piano part is learned in three steps: the right hand, the left hand,
 * then both (handoff 15, 11m). A one-hand step is the same lesson with the
 * other hand played back by the app and left ungraded. And a score is written
 * by hand, not by pitch: the left hand's notes are on the lower staff wherever
 * the hand reaches. So one answer serves both, and a one-hand step plays
 * exactly the notes on that hand's staff.
 *
 * **Where the answer comes from.** A clip that kept its hands apart — two
 * tracks, or two channels — says so, and the importer writes that onto each
 * note as `NoteEvent.hand`. Anything else is read off the music (`inferHands`),
 * because most clips say nothing: an Ableton clip export is one channel.
 */
import type { NoteEvent } from "./types";
import { CLEF_STEP_OFFSET, ledgerSteps, staffStep, type Clef } from "./notation";
import { noteNameIn } from "./notation";
import { gridFor, momentsOf, snapLength, snapTo } from "./quantize";

export type Hand = "R" | "L";
/** A step of a song part: one hand, or both. */
export type StepHand = Hand | "BOTH";

/** The order a part's steps are learned in. */
export const STEP_HANDS: readonly StepHand[] = ["R", "L", "BOTH"];

/** "Right hand", "Left hand", "Both hands" — the step card's title. */
export const HAND_TITLE: Record<StepHand, string> = {
  R: "Right hand",
  L: "Left hand",
  BOTH: "Both hands",
};

/** The same in the capitals buttons and headers use: "LEFT HAND". */
export const HAND_NAME: Record<StepHand, string> = {
  R: "RIGHT HAND",
  L: "LEFT HAND",
  BOTH: "BOTH HANDS",
};

/**
 * A step's name for a button or a header: "PART C · LEFT HAND". A part with
 * no one-hand steps is only ever played with both, so it is just "PART C".
 */
export function stepName(label: string, hand: StepHand, handed: boolean): string {
  return handed ? `${label} · ${HAND_NAME[hand]}` : label;
}

const isHand = (v: unknown): v is Hand => v === "R" || v === "L";

// ------------------------------------------------------------ inference

/**
 * What a hand covers without stretching, and the most it reaches: an octave,
 * and a tenth. Up to the first a span is free; past it each semitone costs
 * `STRETCH_COST`, and past the second `BEYOND_COST` — steep, because a hand
 * simply does not play an eleventh, where it merely prefers not to play a
 * ninth.
 */
const COMFORT = 12;
const STRETCH = 16;
const STRETCH_COST = 1;
const BEYOND_COST = 4;
/**
 * Two hands playing together keep some air between them. A dividing line drawn
 * through a gap under a fifth is charged per semitone it falls short, which is
 * what keeps a triad in one hand instead of splitting it down the middle.
 */
const CLOSE = 7;
const CLOSE_COST = 1;
/**
 * Middle C, and how hard it pulls: a tenth of a point per semitone a struck
 * note sits on the far side of it from its hand. Deliberately the weakest
 * term — it only settles what nothing else does, such as which hand a lone
 * melody is in — because where the hands actually are is the thing being read.
 */
const CENTRE = 60;
const REGISTER_COST = 0.1;
/** A hand joining in, or dropping out, between one moment and the next. */
const ENTER_COST = 2;
/**
 * A hand moving: free within an octave of where it was, then `MOVE_COST` a
 * semitone, capped — a leap of two octaves is no likelier than one of three,
 * and an uncapped charge would rather cross the hands than let one jump.
 */
const REACH = 12;
const MOVE_COST = 0.5;
const MOVE_CAP = 12;
/** How long a hand's place is remembered, in beats: movement is charged less after a pause. */
const MEMORY_BEATS = 2;
/** Costs are compared with this much slack, so a tie is a tie on any machine. */
const COST_EPS = 1e-12;

/** Everything sounding at one onset, and which of it was struck there. */
interface Moment {
  time: number;
  /** Distinct sounding pitches, low to high. */
  pitches: number[];
  /** Struck at this moment, index for index with `pitches`; false is held over. */
  struck: boolean[];
  /** The notes struck here, as indices into the lesson's notes. */
  notes: number[];
}

/**
 * The onsets of a clip, each with what is still held under it.
 *
 * On the clip's own grid — the same one `lessonTargets` snaps to — so notes
 * played a hair apart are one moment, and a note released a hair late is not
 * still sounding at the next one.
 */
function momentsFor(notes: readonly NoteEvent[]): Moment[] {
  const grid = gridFor(momentsOf(notes));
  const at = notes.map((n) => snapTo(n.time, grid));
  const end = notes.map((n, i) => at[i] + snapLength(n.time, n.duration ?? 0, grid));
  const order = notes.map((_, i) => i).sort((a, b) => at[a] - at[b]);

  const out: Moment[] = [];
  let held: number[] = [];
  let i = 0;
  while (i < order.length) {
    const time = at[order[i]];
    const now: number[] = [];
    while (i < order.length && at[order[i]] - time < 1e-9) now.push(order[i++]);
    held = held.filter((n) => end[n] > time + 1e-9);
    const struckHere = new Set(now.map((n) => notes[n].pitch));
    const pitches = [...new Set([...struckHere, ...held.map((n) => notes[n].pitch)])].sort(
      (a, b) => a - b,
    );
    out.push({ time, pitches, struck: pitches.map((p) => struckHere.has(p)), notes: now });
    held.push(...now);
  }
  return out;
}

/** What it costs one hand to span this many semitones. */
function spanCost(span: number): number {
  if (span <= COMFORT) return 0;
  if (span <= STRETCH) return (span - COMFORT) * STRETCH_COST;
  return (STRETCH - COMFORT) * STRETCH_COST + (span - STRETCH) * BEYOND_COST;
}

/** A moment read with its lowest `cut` pitches in the left hand: what that costs. */
function momentCost(m: Moment, cut: number): number {
  const p = m.pitches;
  const k = p.length;
  let cost = 0;
  if (cut > 0) cost += spanCost(p[cut - 1] - p[0]);
  if (cut < k) cost += spanCost(p[k - 1] - p[cut]);
  if (cut > 0 && cut < k) cost += CLOSE_COST * Math.max(0, CLOSE - (p[cut] - p[cut - 1]));
  for (let i = 0; i < k; i++) {
    if (!m.struck[i]) continue;
    cost += REGISTER_COST * (i < cut ? Math.max(0, p[i] - CENTRE) : Math.max(0, CENTRE - p[i]));
  }
  return cost;
}

/** The lowest and highest pitch a hand holds in a moment, or null when it holds none. */
type Reach = readonly [number, number] | null;
const leftOf = (m: Moment, cut: number): Reach =>
  cut > 0 ? [m.pitches[0], m.pitches[cut - 1]] : null;
const rightOf = (m: Moment, cut: number): Reach =>
  cut < m.pitches.length ? [m.pitches[cut], m.pitches[m.pitches.length - 1]] : null;

/** What it costs a hand to get from one moment's notes to the next's. */
function moveCost(from: Reach, to: Reach): number {
  if (!from && !to) return 0;
  if (!from || !to) return ENTER_COST;
  const jump = Math.max(0, to[1] - from[0] - REACH) + Math.max(0, from[1] - to[0] - REACH);
  return MOVE_COST * Math.min(MOVE_CAP, jump);
}

/**
 * The hand each note is played by, read off the music — index for index with
 * `notes`.
 *
 * **Why not a line.** The rule this replaces drew one line across the whole
 * clip (`handSplit`: everything under it left, everything over it right). No
 * line is right for music whose hands move: the printed Lavoe transcription
 * has the left hand on G4 in its mambo and the right hand on F4 in section C,
 * and the old rule, run over that file with its channels hidden, put 24 notes
 * in the wrong hand — and 12, 20 and 44 when the same music was cut into the
 * four-, eight- and sixteen-bar clips it is actually practised from, because
 * a short clip gives one line less to vote with. Those were the notes drawn
 * on the wrong staff.
 *
 * **What it does instead** is what a pianist reading the clip does: at every
 * onset, the sounding notes are split low/high between the hands somewhere —
 * all of them in one hand is also somewhere — and the reading of the whole
 * clip that asks least of two real hands wins. A hand is charged for
 * stretching past an octave, for playing on the far side of middle C, for
 * leaping, and for coming in or dropping out; a split is charged for cutting
 * through a close chord. A note still held stays in the hand that struck it.
 * The cheapest reading over all moments at once is found exactly (Viterbi over
 * the cut at each moment), so a decision early in the clip can be overturned
 * by what the music does later, which is what lets four bars be read as well
 * as a hundred.
 *
 * **How good it is.** Against that file's own channels: 1 note of 2122 in the
 * other hand (a three-octave G at a section change, a true toss-up), and 0, 1
 * and 3 as four-, eight- and sixteen-bar clips. The constants above were not
 * fitted to it: every one can be halved or doubled without moving that score,
 * bar `CENTRE`, which is middle C and holds anywhere from A2 to C4, and
 * `REACH`, which fails at half an octave.
 *
 * It reads where hands would comfortably be, not what a particular edition
 * engraves, and it assumes the hands do not cross. A clip that states its
 * hands is never second-guessed (`handsOf`).
 */
export function inferHands(notes: readonly NoteEvent[]): Hand[] {
  const hands: Hand[] = notes.map(() => "R");
  const moments = momentsFor(notes);
  if (moments.length === 0) return hands;

  // cost[c]: the cheapest reading so far that ends with this moment cut at c.
  let cost = Array.from({ length: moments[0].pitches.length + 1 }, (_, c) =>
    momentCost(moments[0], c),
  );
  const back: Int32Array[] = [new Int32Array(cost.length)];

  for (let g = 1; g < moments.length; g++) {
    const prev = moments[g - 1];
    const cur = moments[g];
    const fresh = 1 / (1 + (cur.time - prev.time) / MEMORY_BEATS);
    // A held note keeps its hand, so the held pitches under the line must be
    // the same ones before and after — counted, since both lists are sorted.
    const heldNow = new Set(cur.pitches.filter((_, x) => !cur.struck[x]));
    const heldUnderPrev = Array.from({ length: cost.length }, (_, j) =>
      prev.pitches.slice(0, j).reduce((n, p) => n + (heldNow.has(p) ? 1 : 0), 0),
    );
    const next = new Array<number>(cur.pitches.length + 1);
    const from = new Int32Array(cur.pitches.length + 1);
    for (let c = 0; c <= cur.pitches.length; c++) {
      const left = leftOf(cur, c);
      const right = rightOf(cur, c);
      const heldUnder = cur.struck.slice(0, c).reduce((n, s) => n + (s ? 0 : 1), 0);
      let best = Infinity;
      let arg = 0;
      for (let j = 0; j < cost.length; j++) {
        if (heldUnderPrev[j] !== heldUnder) continue;
        const total =
          cost[j] + fresh * (moveCost(leftOf(prev, j), left) + moveCost(rightOf(prev, j), right));
        if (total < best - COST_EPS) {
          best = total;
          arg = j;
        }
      }
      next[c] = best + momentCost(cur, c);
      from[c] = arg;
    }
    cost = next;
    back.push(from);
  }

  let cut = 0;
  for (let c = 1; c < cost.length; c++) if (cost[c] < cost[cut] - COST_EPS) cut = c;
  for (let g = moments.length - 1; g >= 0; g--) {
    const m = moments[g];
    for (const n of m.notes) hands[n] = m.pitches.indexOf(notes[n].pitch) < cut ? "L" : "R";
    cut = back[g][cut];
  }
  return hands;
}

/**
 * Readings already made, by the notes they are of. A lesson's notes are never
 * edited in place — an edit replaces the lesson, and the notes are the
 * material, which edit mode does not touch — so the array is the reading's
 * identity, and the home screen can ask for every part's hands on every
 * render without the clips being read again.
 */
const read = new WeakMap<readonly NoteEvent[], readonly Hand[]>();

/**
 * The hand each note is played by, index for index with `notes`. A hand the
 * clip stated wins; anything else is read off the music.
 */
export function handsOf(notes: readonly NoteEvent[]): readonly Hand[] {
  const known = read.get(notes);
  if (known) return known;
  const inferred = notes.every((n) => isHand(n.hand)) ? null : inferHands(notes);
  const hands = notes.map((n, i) => (isHand(n.hand) ? n.hand : inferred![i]));
  read.set(notes, hands);
  return hands;
}

// --------------------------------------------------------------- staves

/** The staves a lesson is written on, and where a note with no hand goes. */
export interface StaffPlan {
  /** Top to bottom: one staff, or the treble over the bass. */
  clefs: readonly Clef[];
  /**
   * On two staves, a strike that hit nothing goes on the lower one when its
   * pitch is under this — it has no hand to say. Half way between where the
   * two hands play.
   */
  strayLine: number;
}

/** Ledger lines a set of pitches needs on a staff in `clef`, counted per note. */
function ledgersIn(pitches: readonly number[], clef: Clef): number {
  let n = 0;
  for (const p of pitches) n += ledgerSteps(staffStep(p) + CLEF_STEP_OFFSET[clef]).length;
  return n;
}

const median = (sorted: readonly number[]): number =>
  sorted.length === 0 ? CENTRE : sorted[Math.floor((sorted.length - 1) / 2)];

/**
 * When a second hand is only a **guest** on the first one's staff: it plays in
 * under an eighth of the clip's beats, and never further than two ledger lines
 * from that staff.
 *
 * The imported Ave Maria arpeggio is one hand for seventy-two bars, and then
 * holds a C under its last four — which takes a second hand, and that is all
 * it takes it for. A staff of its own would be seventy-two bars of rests over
 * a handful of notes, some of them four ledger lines above it. Written where
 * the other hand already is, as a second voice, they are simply the held
 * notes they are.
 */
const GUEST_SHARE = 1 / 8;
const GUEST_LEDGERS = 2;

/** The whole beats a set of notes sounds in. */
function beatsOf(notes: readonly NoteEvent[]): Set<number> {
  const out = new Set<number>();
  for (const n of notes) {
    const first = Math.floor(n.time + 1e-6);
    const last = Math.max(first, Math.ceil(n.time + (n.duration ?? 0) - 1e-6) - 1);
    for (let b = first; b <= last; b++) out.add(b);
  }
  return out;
}

/**
 * The staves a lesson is written on.
 *
 * **Two hands, two staves; one hand, one staff.** A piano part for both hands
 * is written on a grand staff whatever its range — the right hand on the
 * treble staff and the left on the bass, each wherever it reaches. Music for
 * one hand is one line of music and keeps one staff, in whichever clef asks
 * for fewer ledger lines (the treble on a tie): a melody that dips under
 * middle C stays on the treble staff with a ledger or two, and a bass line
 * gets the bass clef rather than a ladder of ledgers under the treble one.
 * A hand that is only a guest (above) does not open a staff either.
 *
 * This used to be decided by range (two ledgers either side of the treble
 * staff), which is a property of the notes and not of how they are played: a
 * montuno with both hands above middle C is two hands all the same.
 */
export function staffPlan(
  notes: readonly NoteEvent[],
  hands: readonly Hand[] = handsOf(notes),
): StaffPlan {
  const all = notes.map((n) => n.pitch);
  const clef: Clef = ledgersIn(all, "bass") < ledgersIn(all, "treble") ? "bass" : "treble";
  const one: StaffPlan = { clefs: [clef], strayLine: CENTRE };

  const left = notes.filter((_, i) => hands[i] === "L");
  const right = notes.filter((_, i) => hands[i] === "R");
  if (left.length === 0 || right.length === 0) return one;

  const sounding = beatsOf(notes).size;
  for (const guest of [left, right]) {
    const brief = beatsOf(guest).size < sounding * GUEST_SHARE;
    const near = guest.every(
      (n) => ledgerSteps(staffStep(n.pitch) + CLEF_STEP_OFFSET[clef]).length <= GUEST_LEDGERS,
    );
    if (brief && near) return one;
  }
  const pitches = (ns: readonly NoteEvent[]) => ns.map((n) => n.pitch).sort((a, b) => a - b);
  return {
    clefs: ["treble", "bass"],
    strayLine: (median(pitches(left)) + median(pitches(right))) / 2,
  };
}

/**
 * Which staff of a plan a note is written on, as an index into its clefs.
 *
 * **By the hand that plays it**, which is how a score is written. The printed
 * Lavoe transcription is the proof that pitch cannot decide it: its left hand
 * plays F4 in the intro and its right hand plays the same F4 in section C,
 * and the score has one on each staff, so no line across the page places
 * both. Only a note with no hand — a strike that hit nothing — is placed by
 * pitch, against `strayLine`.
 */
export function staffOf(plan: StaffPlan, hand: Hand | undefined, pitch: number): number {
  if (plan.clefs.length < 2) return 0;
  return (hand ?? (pitch < plan.strayLine ? "L" : "R")) === "L" ? 1 : 0;
}

/**
 * The steps a part is learned in. A piano part with notes in both hands gets
 * all three; anything else — a pads part, or a piano part that is all one
 * hand — gets one, `BOTH`, since a one-hand step there would either be the
 * whole part again or have nothing in it to play.
 *
 * **An exercise that says how it is played gets that one step** (`Lesson.hand`,
 * which only a song file sets): "Cm left hand" is the left hand and nothing
 * else, wherever it is opened from. A hand it has no notes for falls back to
 * both, so a step can never come up with nothing to play.
 */
export function stepHandsFor(lesson: {
  instrument: string;
  notes: readonly NoteEvent[];
  hand?: StepHand;
}): StepHand[] {
  if (lesson.instrument !== "piano") return ["BOTH"];
  const hands = handsOf(lesson.notes);
  if (lesson.hand === "BOTH") return ["BOTH"];
  if (lesson.hand === "R" || lesson.hand === "L") {
    return hands.includes(lesson.hand) ? [lesson.hand] : ["BOTH"];
  }
  return hands.includes("R") && hands.includes("L") ? [...STEP_HANDS] : ["BOTH"];
}

/** Onsets closer than this are struck together — a chord, not a run. */
export const TOGETHER = 1 / 16;

/** What one hand plays in a part, as the step card says it. */
export interface HandFacts {
  /** Mostly chords, or mostly single notes. */
  kind: "chords" | "notes";
  /** How many chords, or how many notes. */
  count: number;
  low: number;
  high: number;
}

/**
 * What `hand` plays: whether it is mostly chords or single notes, how many,
 * and its lowest and highest pitch. Null for a hand with nothing to play.
 */
export function handFacts(notes: readonly NoteEvent[], hand: Hand): HandFacts | null {
  const hands = handsOf(notes);
  const mine = notes.filter((_, i) => hands[i] === hand);
  if (mine.length === 0) return null;
  const onsets = new Map<number, Set<number>>();
  for (const n of mine) {
    const key = Math.round(n.time / TOGETHER);
    const at = onsets.get(key);
    if (at) at.add(n.pitch);
    else onsets.set(key, new Set([n.pitch]));
  }
  const chords = [...onsets.values()].filter((s) => s.size >= 2).length;
  const pitches = mine.map((n) => n.pitch);
  const kind = chords * 2 > onsets.size ? "chords" : "notes";
  return {
    kind,
    count: kind === "chords" ? chords : mine.length,
    low: Math.min(...pitches),
    high: Math.max(...pitches),
  };
}

/**
 * The step card's second line: "Single notes on top · 38 notes, C4 to A5",
 * "Chords underneath · 12 chords, F2 to B3", or for both hands what passing
 * it does — `completes` is what it completes, "Part C" or "the song".
 * `fifths` is the key the part is read in, which is what its lowest and
 * highest notes are named in.
 */
export function describeStep(
  notes: readonly NoteEvent[],
  hand: StepHand,
  completes: string,
  fifths: number,
): string {
  if (hand === "BOTH") return `Both hands together · passing this completes ${completes}`;
  const f = handFacts(notes, hand);
  const where = hand === "R" ? "on top" : "underneath";
  if (!f) return `Nothing for this hand ${where}`;
  const what = f.kind === "chords" ? "Chords" : "Single notes";
  const unit = f.kind === "chords" ? (f.count === 1 ? "chord" : "chords") : f.count === 1 ? "note" : "notes";
  return `${what} ${where} · ${f.count} ${unit}, ${noteNameIn(f.low, fifths)} to ${noteNameIn(f.high, fifths)}`;
}
