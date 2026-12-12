/**
 * Which name a note outside the key is written under, read off the music.
 *
 * A black key has two names, and `spell` picks between them knowing only the
 * key. That is all a label can know, and on a staff it is not enough: C major
 * writes the same key A♭ in a bar of F minor and G♯ in a bar of E major, and
 * a reader who is shown the wrong one sees an augmented second where a third
 * was played. A printed score is never in doubt, because whoever wrote it
 * knew the harmony. This reads the harmony off the notes instead.
 *
 * **The rule is the line of fifths** (`fifthsOf`). Notes that belong together
 * sit close together on it — a triad spans four steps, a whole key seven —
 * and a note's two names are twelve steps apart. So each bar's notes outside
 * the key are named, together, whichever way leaves the bar **most compact**
 * on that line, the key itself counting as part of the bar (`KEY_SHARE`).
 * F A♭ C is three steps wide; F G♯ C is nine.
 *
 * Where a note goes is heard as well, because harmony does not always say,
 * and about a note that is no part of it has nothing to say:
 *
 * - **A note that steps straight up a semitone is a leading note**, and is
 *   written as one: D♯ to E, never E♭ to E♮. This is the one melodic rule
 *   every score keeps — the lower neighbour, the approach from below — and
 *   such a note is **settled before the harmony is read and left out of it**:
 *   it only leads somewhere, so the chord under it neither names it nor is
 *   coloured by it. However much C there is under D D♯ E, it is an approach.
 *   Three things keep that from reaching too far. **It is a rule about
 *   lines** (`isLine`): a note struck inside a chord is named by that chord,
 *   and where the notes struck with it are struck again and it alone has slid
 *   up, that is F minor turning major and the chord keeps its own third. **It
 *   has to be all the bar does with that key**: if the bar also holds it as
 *   a note that goes nowhere — the A♭s of an F minor arpeggio, the last of
 *   which happens to run into an A — the bar's name stands for all of them.
 *   **And there is no such rule going down**, on purpose: the leading note of
 *   a minor key falls to the seventh under it in every song with a line
 *   cliché (A, G♯, G♮, F♯ over A minor) and is still G♯, as the third of a
 *   dominant is when the next chord takes it back.
 * - **Where it goes in the end** (`RISE_COST`, `FALL_COST`), once it has
 *   stopped being repeated. A diminished seventh is the same shape on the
 *   line of fifths either way up, so nothing above can name its notes; the A♭
 *   of B D F A♭ falls to G in the next bar, and that is how it is known. Worth
 *   a little, and a fall the least: enough to settle a dead heat.
 *
 * With nothing to go on a note takes the key's own habit (`spell`).
 *
 * Decided **per bar and per pitch class**, for both hands at once: a harmony
 * belongs to the bar and not to a staff, and it keeps every A♭ of a bar an
 * A♭. Pure, per invariant 2.
 *
 * **What it cannot do, so nobody goes looking for a constant to fix it.** A
 * bar is read as one harmony. Two chords far apart on the line of fifths in
 * one bar — D♭ then G7 in three flats, B♭ then E in A minor — pull each
 * other's notes, and the leading note can come out C♭ or A♭. Counting notes
 * that sound together a second time was tried for exactly this and taken out
 * again: where the chord is spread out and a tune passes over it, what
 * sounds at one instant is not the chord, and it turned the C♯ of the Ave
 * Maria's bar 32 into a D♭ under the melody's passing F. And the signature
 * does not say major or minor, so the note a semitone under the minor tonic
 * is as near one name as the other until a bar says which; holding a piece
 * that uses it a lot to its sharp name was tried too, and a four-bar loop of
 * C and F minor uses its A♭ exactly as much as one of C minor and G7 uses
 * its B♮.
 */
import {
  fifthsOf,
  raisedByDefault,
  spellAs,
  writingsOf,
  type Spelling,
  type Written,
} from "./notation";

/** A note of the pattern, as far as naming it goes — a `TargetNote` is one. */
export interface SpelledNote {
  /** MIDI pitch. */
  lane: number;
  /** Onset, in beats from the start of the pattern. */
  beat: number;
  /** Its length in beats; 0 when the clip carries none. */
  written: number;
  /** The hand that plays it, where known: a line is followed within one hand. */
  hand?: string;
}

/**
 * How much the key itself weighs in a bar, as a share of the bar's own notes.
 * It sits at the middle of its seven notes on the line of fifths, and is what
 * names a note in a bar that says nothing else: ♯4 and ♭7 firmly, ♯1 and ♭3
 * by less.
 */
const KEY_SHARE = 0.5;
/** A note with no length to speak of still counts as this many beats. */
const MIN_WEIGHT = 0.25;
/**
 * The price of writing a note against where it goes in the end, per beat of
 * it. A rise is worth more than a fall, for the reason a fall is no rule at
 * all above: the notes that fall against their names are among the commonest
 * chromatic notes there are. A fall settles a dead heat and no more. A rise
 * also has to outweigh the lean of a
 * neighbouring chord — C, C augmented, C6 in one bar leans to A♭ by 3 a beat
 * and is G♯ — and has to stay under 9, which is all that keeps the E♭ of the
 * prelude's bar 28, a diminished seventh whose seventh happens to go up.
 */
const RISE_COST = 4;
const FALL_COST = 1;
/** The key's habit, as a price: only ever what makes a dead heat come out one way. */
const HABIT_COST = 1e-3;

const EPS = 1e-6;
const mod12 = (n: number): number => ((n % 12) + 12) % 12;

/** What where a note goes says about its name. */
interface Lean {
  /** It steps straight up a semitone: a leading note. */
  leads: boolean;
  /** Where its pitch goes once it stops coming back: 1 up, -1 down, 0 no saying. */
  drift: number;
}

/**
 * How every note of a pattern is written, index for index with `notes`.
 * See the top of this file.
 */
export function spellNotes(
  notes: readonly SpelledNote[],
  fifths: number,
  beatsPerBar: number,
): Spelling[] {
  const ways = notes.map((n) => writingsOf(n.lane, fifths));
  // Settled from the start: a note in the key, and one with only one name.
  const chosen: (Written | null)[] = ways.map(
    (w) => w.inKey ?? (w.raised && w.lowered ? null : (w.raised ?? w.lowered)),
  );
  const open = chosen.map((w) => w === null);
  /** Settled as a leading note, and no part of any bar's harmony. */
  const leading = notes.map(() => false);

  if (open.some(Boolean)) {
    const lengthOf = (n: SpelledNote) => Math.max(n.written, MIN_WEIGHT);
    const barOf = (beat: number) => Math.floor(beat / beatsPerBar + EPS);
    const leans = leanings(notes, open, lengthOf, beatsPerBar);

    // Each bar's notes: the ones struck in it, and the ones still sounding.
    const struck = new Map<number, number[]>();
    const heldInto = new Map<number, number[]>();
    const push = (m: Map<number, number[]>, bar: number, i: number) => {
      const list = m.get(bar);
      if (list) list.push(i);
      else m.set(bar, [i]);
    };
    notes.forEach((n, i) => {
      const first = barOf(n.beat);
      push(struck, first, i);
      // The last bar it sounds in: one that it only reaches the barline of is not it.
      const last = Math.ceil((n.beat + lengthOf(n)) / beatsPerBar - EPS) - 1;
      for (let bar = first + 1; bar <= last; bar++) push(heldInto, bar, i);
    });

    // In time order, so a note held into a bar has been named by then.
    for (const bar of [...struck.keys()].sort((a, b) => a - b)) {
      const mine = struck.get(bar)!;
      // A key the bar only ever uses to lead up is a leading note, and that
      // is all there is to say about it. What is left is the harmony's.
      const pcs: number[] = [];
      for (const pc of new Set(mine.filter((i) => open[i]).map((i) => mod12(notes[i].lane)))) {
        const its = mine.filter((i) => open[i] && mod12(notes[i].lane) === pc);
        if (!its.every((i) => leans[i].leads)) {
          pcs.push(pc);
          continue;
        }
        for (const i of its) {
          chosen[i] = ways[i].raised;
          leading[i] = true;
        }
      }
      if (pcs.length === 0) continue;

      const start = bar * beatsPerBar;
      const heard = [...mine, ...(heldInto.get(bar) ?? [])];
      const weights = heard.map((i) => {
        const n = notes[i];
        const from = Math.max(n.beat, start);
        const to = Math.min(n.beat + lengthOf(n), start + beatsPerBar);
        return Math.max(to - from, MIN_WEIGHT);
      });

      // Every way of naming the bar's outside notes: bit k set writes `pcs[k]` raised.
      let best = Infinity;
      let bestMask = 0;
      for (let mask = 0; mask < 1 << pcs.length; mask++) {
        let total = 0;
        let sum = 0;
        let squares = 0;
        let price = 0;
        for (let h = 0; h < heard.length; h++) {
          const i = heard[h];
          if (leading[i]) continue;
          const w = weights[h];
          let name = chosen[i];
          if (!name) {
            const up = ((mask >> pcs.indexOf(mod12(notes[i].lane))) & 1) === 1;
            name = up ? ways[i].raised! : ways[i].lowered!;
            if (up ? leans[i].drift < 0 : leans[i].drift > 0) price += (up ? FALL_COST : RISE_COST) * w;
            if (raisedByDefault(notes[i].lane, fifths) !== up) price += HABIT_COST * w;
          }
          const x = fifthsOf(name);
          total += w;
          sum += w * x;
          squares += w * x * x;
        }
        // The key, at the middle of its seven notes on the line.
        const key = KEY_SHARE * total;
        const centre = fifths + 2;
        const mean = total > 0 ? (sum + key * centre) / (total + key) : centre;
        // Σ w·(x − mean)², the key's own term included.
        const cost = squares + key * centre * centre - (total + key) * mean * mean + price;
        if (cost < best - 1e-9) {
          best = cost;
          bestMask = mask;
        }
      }
      for (const i of mine) {
        if (chosen[i]) continue;
        const up = ((bestMask >> pcs.indexOf(mod12(notes[i].lane))) & 1) === 1;
        chosen[i] = up ? ways[i].raised : ways[i].lowered;
      }
    }
  }
  return notes.map((n, i) => spellAs(n.lane, chosen[i]!, fifths));
}

/** Which way each open note leans, from where it goes. */
function leanings(
  notes: readonly SpelledNote[],
  open: readonly boolean[],
  lengthOf: (n: SpelledNote) => number,
  beatsPerBar: number,
): Lean[] {
  const leans: Lean[] = notes.map(() => ({ leads: false, drift: 0 }));

  // --- Whether it steps straight up, followed within its own hand.
  const hands = new Map<string, number[]>();
  notes.forEach((n, i) => {
    const key = n.hand ?? "";
    const list = hands.get(key);
    if (list) list.push(i);
    else hands.set(key, [i]);
  });
  for (const list of hands.values()) {
    list.sort((a, b) => notes[a].beat - notes[b].beat);
    for (let at = 0; at < list.length; at++) {
      if (!open[list[at]]) continue;
      const lane = notes[list[at]].lane;
      // What follows a note is the first thing struck once it is over. A note
      // struck under it, while it is barely begun, is another voice; one
      // struck as it ends is the next note played legato. The same note
      // again is not a move, so the search goes on from there; and after a
      // beat of silence nothing follows it at all.
      let from = at;
      for (;;) {
        const n = notes[list[from]];
        const end = n.beat + lengthOf(n);
        const half = n.beat + lengthOf(n) / 2;
        let next = Infinity;
        let up = -1;
        let down = false;
        let again = -1;
        for (let k = from + 1; k < list.length; k++) {
          const other = notes[list[k]];
          if (other.beat <= half + EPS) continue;
          if (other.beat > Math.min(next, end + 1) + EPS) break;
          if (other.beat >= end - EPS) next = other.beat;
          if (other.lane === lane + 1 && up < 0) up = k;
          else if (other.lane === lane - 1) down = true;
          else if (other.lane === lane && again < 0) again = k;
        }
        if (up >= 0 || down) {
          leans[list[at]].leads = up >= 0 && !down && isLine(list, from, up);
          break;
        }
        if (again < 0) break;
        from = again;
      }
    }
  }

  /**
   * Whether the step from the note at `was` to the one at `now` is a line's.
   *
   * A line is one note at a time, or one doubled — in octaves, or with a
   * single other note as a melody in thirds is. Struck with two other notes
   * it is a chord and the chord's to name. And a line moves: if anything
   * struck with it is struck again where it lands, the chord stayed and
   * changed colour.
   */
  function isLine(list: readonly number[], was: number, now: number): boolean {
    const together = (at: number): Set<number> => {
      const beat = notes[list[at]].beat;
      const lanes = new Set<number>();
      for (let k = at - 1; k >= 0 && notes[list[k]].beat >= beat - EPS; k--) lanes.add(notes[list[k]].lane);
      for (let k = at + 1; k < list.length && notes[list[k]].beat <= beat + EPS; k++) lanes.add(notes[list[k]].lane);
      return lanes;
    };
    const before = together(was);
    const others = new Set<number>();
    for (const lane of before) others.add(mod12(lane));
    others.delete(mod12(notes[list[was]].lane));
    if (others.size > 1) return false;
    for (const lane of together(now)) if (before.has(lane)) return false;
    return true;
  }

  // --- Where its pitch goes once it stops coming back, in either hand.
  const byPitch = new Map<number, number[]>();
  notes.forEach((n, i) => {
    const list = byPitch.get(n.lane);
    if (list) list.push(i);
    else byPitch.set(n.lane, [i]);
  });
  for (const list of byPitch.values()) list.sort((a, b) => notes[a].beat - notes[b].beat);
  /** The first onset of `pitch` after `beat`, no later than `until`. */
  const firstAfter = (pitch: number, beat: number, until: number): number | null => {
    for (const i of byPitch.get(pitch) ?? []) {
      const b = notes[i].beat;
      if (b > until + EPS) return null;
      if (b > beat + EPS) return b;
    }
    return null;
  };
  for (const [pitch, list] of byPitch) {
    if (!open[list[0]]) continue;
    // Runs of the pitch coming back within a bar of where it last stopped.
    let from = 0;
    while (from < list.length) {
      let to = from;
      let end = notes[list[to]].beat + lengthOf(notes[list[to]]);
      while (to + 1 < list.length && notes[list[to + 1]].beat <= end + beatsPerBar + EPS) {
        to++;
        end = Math.max(end, notes[list[to]].beat + lengthOf(notes[list[to]]));
      }
      const last = notes[list[to]].beat;
      const above = firstAfter(pitch + 1, last, end + beatsPerBar);
      const below = firstAfter(pitch - 1, last, end + beatsPerBar);
      let drift = 0;
      if (above !== null && (below === null || above < below - EPS)) drift = 1;
      else if (below !== null && (above === null || below < above - EPS)) drift = -1;
      for (let k = from; k <= to; k++) leans[list[k]].drift = drift;
      from = to + 1;
    }
  }
  return leans;
}

/**
 * One writing for every pitch the music uses — for a label that stands for a
 * key wherever it is struck: its name on the keyboard, a lane in the summary.
 *
 * The way the music writes that note most often, **counted over every
 * octave**: a piece that has A♭ in three octaves and one passing G♯ has A♭
 * keys, all of them. The earlier writing on a tie.
 *
 * `spelt` is `spellNotes`' answer for the same `notes`.
 */
export function commonSpellings(
  notes: readonly SpelledNote[],
  spelt: readonly Spelling[],
): Map<number, Spelling> {
  // Per pitch class, the writings met: the first note written that way, and
  // how many are. Two writings of one pitch in one key never share an
  // alteration, so that is what tells them apart.
  const met = new Map<number, { first: number; count: number }[]>();
  notes.forEach((n, i) => {
    const pc = mod12(n.lane);
    let ways = met.get(pc);
    if (!ways) met.set(pc, (ways = []));
    const way = ways.find((w) => spelt[w.first].alter === spelt[i].alter);
    if (way) way.count++;
    else ways.push({ first: i, count: 1 });
  });
  const out = new Map<number, Spelling>();
  for (const n of notes) {
    if (out.has(n.lane)) continue;
    const { first } = met.get(mod12(n.lane))!.reduce((a, b) => (b.count > a.count ? b : a));
    // The same letter in this note's own octave: seven steps for every twelve semitones.
    out.set(n.lane, {
      ...spelt[first],
      step: spelt[first].step + ((n.lane - notes[first].lane) / 12) * 7,
    });
  }
  return out;
}
