/**
 * A clip written out as a score.
 *
 * The sheet view used to have no score at all. Every frame it took whatever
 * notes were on screen and re-derived, piece by piece, how each might be
 * written: one figure per onset (shared by both hands), rests from the gaps,
 * beams from the figures, accidentals from the bar so far. Each piece had its
 * own shortcut, and the shortcuts are where it parted from the printed page —
 * a note held over a barline was drawn as one figure that does not fit its
 * bar, a note held under moving ones gave its length to all of them, and the
 * two hands were made to share a rhythm.
 *
 * This is the missing model: the pattern is **written once**, the way an
 * engraver would write it, and the renderer only draws what it says.
 *
 * - Each note is on its hand's staff (`staffOf`).
 * - A staff holds **one voice, and a second only where it has to**: where
 *   something is held while other notes move against it. Notes struck together
 *   with one length are a chord and share a stem — and in a clip that was
 *   played, so are notes only *let go* apart (`levelChords`).
 * - A length is **spelled** as a figure, or as figures tied together when no
 *   one figure fits where it stands: never across a barline, and never hiding
 *   the beat it straddles.
 * - Rests, beams, stem directions, dots and accidentals are worked out per
 *   voice, per bar and per staff — once, for the whole pattern.
 *
 * Pure, per invariant 2: positions come out in beats and staff steps, and the
 * renderer decides what either is worth in pixels. Nothing here touches the
 * scorer — what a note is worth on the page and how long it must be held are
 * separate questions (see `TargetNote.written`).
 */
import { staffOf, type Hand, type StaffPlan } from "./hands";
import {
  CLEF_STEP_OFFSET,
  FIGURES,
  FIGURE_BEAMS,
  FIGURE_BEATS,
  MIN_NOTE_GAP_PX,
  QUICK_NOTE_GAP_PX,
  barAccidentals,
  beamGroups,
  degreeLabel,
  figureFor,
  silenceRests,
  stemsUp,
  type Clef,
  type Figure,
  type Spelling,
} from "./notation";
import { spellNotes } from "./spelling";

/** A note of the pattern, as the score needs it — a `TargetNote` is one. */
export interface ScoreNote {
  /** MIDI pitch. */
  lane: number;
  /** Onset, in beats from the start of the pattern. */
  beat: number;
  /** The length the clip carries, in beats; 0 when it carries none. */
  written: number;
  hand?: Hand;
  /** The other hand of a one-hand step: written, and not asked for. */
  accompaniment?: boolean;
}

/** One notehead. */
export interface ScoreHead {
  /** Which note of the pattern this is a head of — the instance that inks it. */
  note: number;
  /** Its line or space, in steps above its own staff's bottom line. */
  step: number;
  /** What is drawn before it, if anything. */
  accidental: "sharp" | "flat" | "natural" | null;
  /**
   * Which column its accidental stands in, counted leftwards from the heads:
   * 0 is hard against them. Accidentals too close to stand one above the other
   * step out to the left, as on the printed page.
   */
  accidentalColumn: number;
  /**
   * Set on the far side of the stem. Two notes a second apart cannot share a
   * side — their heads would overlap — so the upper of the pair goes right of
   * an up-stem and the lower goes left of a down-stem.
   */
  flipped: boolean;
  /**
   * The space its augmentation dot sits in, as a step on its own staff; null
   * on an undotted chord. A note on a line takes the space above, or the one
   * below when a neighbour's dot is already there.
   */
  dot: number | null;
  /**
   * The chord this head is tied on to — the same note, continued — as an
   * index into `Score.chords`, or -1 where the note ends.
   */
  tieTo: number;
  /** Which way that tie curves: over the heads, or under them. */
  tieUp: boolean;
}

/** Heads sharing a stem: a single note, or a chord. */
export interface ScoreChord {
  /** Index into `Score.clefs`. */
  staff: number;
  /** Onset, in beats from the start of the pattern. */
  beat: number;
  figure: Figure;
  dotted: boolean;
  /** Low to high. */
  heads: ScoreHead[];
  /** Which way its stem points. */
  up: boolean;
  /**
   * Struck at this beat. False for the rest of a tied note: drawn, and held,
   * but nothing is played there.
   */
  struck: boolean;
  /** The beam it hangs from, as an index into `Score.beams`, or -1 for its own flag. */
  beam: number;
  /**
   * Set a notehead to the right of its beat: the lower of two voices, where
   * its heads would land on the upper voice's. The two stems then meet in the
   * middle, the upper note left of them and the lower right.
   */
  shifted: boolean;
  /**
   * The figure of the lower voice's chord, where that one stepped aside into
   * the place this one's dots would stand: they go past its heads as well,
   * and the figure is how wide those are. Null for every other chord.
   */
  dotsPast: Figure | null;
}

/** One stroke of a beam, between two of its chords. */
export interface ScoreStroke {
  /** 0 is the outermost stroke, at the stems' tips; each one after sits nearer the heads. */
  level: number;
  /** The members it runs between, as positions in `ScoreBeam.chords`. */
  from: number;
  to: number;
  /**
   * Zero for a stroke between two stems. A note with more beams than either
   * neighbour gets a stub on its own stem instead: 1 pointing on to the next
   * note, -1 back to the one before.
   */
  stub: -1 | 0 | 1;
}

/** A run of chords under one beam. */
export interface ScoreBeam {
  /** Indices into `Score.chords`, in time order. */
  chords: number[];
  up: boolean;
  strokes: ScoreStroke[];
  /** The most strokes stacked on any one stem — what the stems have to clear. */
  depth: number;
}

/** A silence, drawn. */
export interface ScoreRest {
  staff: number;
  beat: number;
  figure: Figure;
  /**
   * Steps off its usual seat: up for the upper of two voices and down for the
   * lower, so each voice's silences read as its own.
   */
  shift: number;
  /**
   * The bar's own rest: the staff has nothing in this bar at all. It is drawn
   * in the middle of the bar rather than on its first beat, because it is a
   * statement about the bar and nothing happens on the downbeat.
   */
  wholeBar: boolean;
  /**
   * A silence of the other hand's, in a one-hand step: its voice has nothing
   * in this bar that the player is asked for. Drawn in that hand's ink.
   */
  accompaniment: boolean;
}

/** What the degree row says under one beat. */
export interface ScoreDegrees {
  /** The beat they are struck at. */
  beat: number;
  /**
   * Each degree struck there, on either staff, **once**, low to high: what it
   * is called, and the note it is named for — the lowest struck with it that
   * the player is asked for, or failing one the lowest there is.
   */
  parts: { label: string; note: number }[];
}

export interface Score {
  clefs: readonly Clef[];
  /** In time order. */
  chords: ScoreChord[];
  beams: ScoreBeam[];
  rests: ScoreRest[];
  /** The degree row, a group for every beat something is struck at, in time order. */
  degrees: ScoreDegrees[];
  /** The distinct beats something is drawn at, ascending. */
  beats: number[];
  /**
   * The gap the zoom gives two staff spaces (`sheetPxPerBeat`): the closest
   * two of `beats` — unless they are a quick note passing through, which is
   * set closer and so asks for less (`zoomGap`). Zero with fewer than two.
   */
  gap: number;
  /** The pattern's length. Everything above repeats every this many beats. */
  loopBeats: number;
}

export interface ScoreOptions {
  beatsPerBar: number;
  /** The pattern's length in beats — whole bars. */
  loopBeats: number;
  keyFifths: number;
  staves: StaffPlan;
  /**
   * The clip was played rather than written down (`wasPlayed`), so a length
   * says when a finger left its key and not how long the note is.
   */
  played: boolean;
}

const EPS = 1e-6;

// ------------------------------------------------------------- lengths

/** Every value a length can be spelled in — each figure, dotted and plain — longest first. */
const VALUES: readonly { figure: Figure; dotted: boolean; beats: number; base: number }[] =
  FIGURES.flatMap((figure) => [
    { figure, dotted: true, beats: FIGURE_BEATS[figure] * 1.5, base: FIGURE_BEATS[figure] },
    { figure, dotted: false, beats: FIGURE_BEATS[figure], base: FIGURE_BEATS[figure] },
  ]);

const multipleOf = (t: number, v: number): boolean => Math.abs(t / v - Math.round(t / v)) < EPS;

/**
 * Whether a figure may stand at `at` beats into its bar.
 *
 * Two rules, and between them they are most of what makes a rhythm readable
 * at sight. A figure starts on its own grid or half way between — a crotchet
 * on a quaver, never on a stray semiquaver. And it **does not hide a beat
 * twice its size** unless it starts on one: a crotchet may sit across the
 * middle of a beat pair (quaver, crotchet, quaver), but not across the half
 * bar, where the reader needs to see beat three. What cannot stand is cut at
 * the beat it would hide and tied.
 */
function mayStand(at: number, base: number, beats: number): boolean {
  if (!multipleOf(at, base / 2)) return false;
  const strong = base * 2;
  if (multipleOf(at, strong)) return true;
  const next = (Math.floor(at / strong + EPS) + 1) * strong;
  return at + beats <= next + EPS;
}

/**
 * The chords of a clip that was **played**, each given one length.
 *
 * Fingers do not leave the keys together. One note of a chord is let go a
 * little before the next, the grid puts the two ends on different beats, and
 * a crotchet beside a quaver reads as two voices: stems both ways, flags, and
 * rests for a silence nobody played. The performance of El Día de Mi Suerte
 * has a hundred and two of those, every one of them a plain chord where the
 * same music was written down.
 *
 * So notes struck together take the longest one's length — it is the chord
 * that is held, and the last finger says for how long — unless something is
 * **struck against it** while it sounds, which is what a second voice is for,
 * or a note was let go in the first half of it, which is short on purpose. The
 * last note running a little into the next strike is legato, as it is for a
 * note on its own (`TRIM`).
 *
 * `lengths` is one per note of `mine`, a staff's notes, and is written in
 * place; `onsets` is where they are struck, ascending.
 */
function levelChords(
  mine: readonly number[],
  notes: readonly ScoreNote[],
  lengths: Map<number, number>,
  onsets: readonly number[],
): void {
  onsets.forEach((beat, k) => {
    const struck = mine.filter((i) => notes[i].beat === beat);
    const longest = Math.max(...struck.map((i) => lengths.get(i)!));
    const over = beat + longest - (onsets[k + 1] ?? Infinity);
    if (over >= longest / 2 - EPS) return;
    for (const i of struck) if (lengths.get(i)! >= longest / 2 - EPS) lengths.set(i, longest);
  });
}

/** One written figure of a longer note. */
export interface Spelled {
  beat: number;
  figure: Figure;
  dotted: boolean;
}

/**
 * A length, as the figures it is written in — one, or several tied.
 *
 * Cut at every barline first, since nothing is written across one. Within a
 * bar it takes the longest figure that fits and may stand where it is
 * (`mayStand`), then the next, until the length is used up: a minim starting
 * on the last quaver of beat two is a quaver tied to a dotted crotchet, which
 * is how it is printed.
 *
 * A length no chain of figures can spell — a triplet's third of a beat — gets
 * the single figure nearest it, exactly as a lone note always did: there are
 * no tuplets here, and three tied fragments would misstate the rhythm worse
 * than one approximate quaver.
 */
export function spellLength(beat: number, length: number, beatsPerBar: number): Spelled[] {
  const out: Spelled[] = [];
  const end = beat + length;
  let t = beat;
  while (t < end - EPS) {
    const barStart = Math.floor(t / beatsPerBar + EPS) * beatsPerBar;
    const stop = Math.min(end, barStart + beatsPerBar);
    const piece: Spelled[] = [];
    let at = t;
    while (at < stop - EPS) {
      const v = VALUES.find(
        (x) => x.beats <= stop - at + EPS && mayStand(at - barStart, x.base, x.beats),
      );
      if (!v) break;
      piece.push({ beat: at, figure: v.figure, dotted: v.dotted });
      at += v.beats;
    }
    if (at < stop - EPS) out.push({ beat: t, ...figureFor(stop - t) });
    else out.push(...piece);
    t = stop;
  }
  return out;
}

// -------------------------------------------------------------- voices

/** Notes struck together with one length: what becomes a chord. */
interface Group {
  beat: number;
  length: number;
  /** Indices into the pattern's notes. */
  notes: number[];
  /** Mean pitch, for telling one line from another. */
  pitch: number;
  voice: number;
}

/**
 * What it costs to give a voice a group, when the voice is free to take it:
 * half a point a semitone it has to move and four a doubling its note values
 * change by, each capped at twelve. A line is recognised by staying near
 * where it was and moving in the values it has been moving in — a melody in
 * minims over an accompaniment in quavers is two lines by the second alone.
 */
const PITCH_COST = 0.5;
const LENGTH_COST = 4;
const LIKENESS_CAP = 12;
/**
 * The other prices, each well clear of the one below so that the order is the
 * rule: a voice still sounding by **less than half its note** is legato, and
 * is shortened to make room for next to nothing (`TRIM`); a voice never used
 * is worth more than any free one (`UNUSED`); starting a second voice in a bar
 * that has managed with one costs more than any way of staying in one
 * (`SECOND_VOICE`); a third length struck with two others takes the nearer
 * one's (`MERGE`); and only when both voices are truly busy is a note cut
 * short to let the next one in (`CUT`).
 */
const TRIM = 4;
const UNUSED = 25;
const SECOND_VOICE = 50;
const MERGE = 200;
const CUT = 1000;

interface Voice {
  last: Group | null;
  /** Where its last group stops sounding. */
  end: number;
}

/**
 * Sort one staff's groups into its two voices.
 *
 * **One voice unless the music overlaps.** Most of a piano part is one thing
 * at a time per hand, and writing that as two voices — a bass note in one, the
 * chord after it in the other, each trailing rests — is correct and
 * unreadable. A second voice is opened only when a group arrives while the
 * first is still sounding, and not merely overlapping: a note that runs into
 * the next by less than half its own length is legato playing, and is written
 * at the length it was meant.
 *
 * Voices are filled in time order by cheapest fit, the prices above. Two
 * voices is all a staff gets: a third simultaneous length takes the nearer
 * one's, and a third overlapping line cuts the note it lands on.
 */
function assignVoices(groups: Group[], beatsPerBar: number): void {
  const voices: [Voice, Voice] = [
    { last: null, end: 0 },
    { last: null, end: 0 },
  ];
  // Longest first within an onset, so the held note claims its voice before
  // the moving one arrives to be sent to the other.
  groups.sort((a, b) => a.beat - b.beat || b.length - a.length || b.pitch - a.pitch);

  for (const g of groups) {
    const barStart = Math.floor(g.beat / beatsPerBar + EPS) * beatsPerBar;
    const inBar = (v: Voice) =>
      v.last !== null && (v.end > barStart + EPS || v.last.beat >= barStart - EPS);
    const cost = (v: Voice, other: Voice): number => {
      if (!v.last) return inBar(other) ? SECOND_VOICE : UNUSED;
      const likeness =
        Math.min(LIKENESS_CAP, PITCH_COST * Math.abs(g.pitch - v.last.pitch)) +
        Math.min(LIKENESS_CAP, LENGTH_COST * Math.abs(Math.log2(g.length / v.last.length)));
      if (Math.abs(v.last.beat - g.beat) < EPS) return MERGE + likeness;
      const over = v.end - g.beat;
      if (over > EPS) return (over < v.last.length / 2 - EPS ? TRIM : CUT) + likeness;
      return (!inBar(v) && inBar(other) ? SECOND_VOICE : 0) + likeness;
    };
    const pick = cost(voices[1], voices[0]) < cost(voices[0], voices[1]) - EPS ? 1 : 0;
    const v = voices[pick];
    if (v.last && Math.abs(v.last.beat - g.beat) < EPS) {
      // A third length at one onset: it joins the chord already there.
      v.last.notes.push(...g.notes);
      g.notes = [];
      continue;
    }
    // Still sounding: shortened to here, whether as legato or as a cut.
    if (v.last && v.end > g.beat + EPS) v.last.length = g.beat - v.last.beat;
    g.voice = pick;
    v.last = g;
    v.end = g.beat + g.length;
  }
}

// ---------------------------------------------------------------- build

/** A group's stretch within one bar, before it is spelled. */
interface Piece {
  group: Group;
  beat: number;
  length: number;
  /** The first piece of its group — the one that is struck. */
  first: boolean;
}

/**
 * How far a voice's rests move off the middle line when it shares a bar: two
 * spaces, up for the upper voice and down for the lower — or further, to
 * stand clear of the other voice's notes at the same beat (`REST_CLEAR`
 * steps from the nearest head).
 */
const VOICE_REST_SHIFT = 4;
const REST_CLEAR = 4;
/** The step every rest is seated about (`REST_SEAT`): the middle line. */
const REST_STEP = 4;

/** A chord being written, with what the later passes need to know about it. */
interface Draft {
  chord: ScoreChord;
  /** 1 for the upper of two voices in its bar, -1 for the lower, 0 alone in it. */
  role: number;
}

const isOdd = (n: number): boolean => ((n % 2) + 2) % 2 === 1;
const hollow = (f: Figure): boolean => f === "whole" || f === "half";

/** Write a pattern out as a score. See the top of this file. */
export function buildScore(notes: readonly ScoreNote[], o: ScoreOptions): Score {
  const { beatsPerBar, loopBeats, keyFifths, staves, played } = o;
  const drafts: Draft[] = [];
  const beams: ScoreBeam[] = [];
  const rests: ScoreRest[] = [];
  const bars = Math.max(1, Math.round(loopBeats / beatsPerBar));
  const barOf = (beat: number) => Math.floor(beat / beatsPerBar + EPS);
  // Every note's name, read off the music once for the whole pattern: which
  // of a black key's two names it takes is a matter of the bar it is in.
  const spelt = spellNotes(notes, keyFifths, beatsPerBar);

  staves.clefs.forEach((clef, staff) => {
    const mine: number[] = [];
    notes.forEach((n, i) => {
      if (n.beat < loopBeats - EPS && staffOf(staves, n.hand, n.lane) === staff) mine.push(i);
    });
    const theirs = (is: readonly number[]) =>
      is.length > 0 && is.every((i) => notes[i].accompaniment === true);

    // What each note is worth: its written length, or — carrying none, like a
    // pad hit or a clip whose note-offs never came — the gap to the next onset.
    // Nothing is written past the end of the pattern, where it starts again.
    const onsets = [...new Set(mine.map((i) => notes[i].beat))].sort((a, b) => a - b);
    const lengthOf = (n: ScoreNote): number => {
      const next = onsets.find((b) => b > n.beat + EPS) ?? loopBeats;
      const length = n.written > EPS ? n.written : next - n.beat;
      return Math.min(length, loopBeats - n.beat);
    };
    const lengths = new Map(mine.map((i) => [i, lengthOf(notes[i])]));
    if (played) levelChords(mine, notes, lengths, onsets);
    const byKey = new Map<string, Group>();
    for (const i of mine) {
      const n = notes[i];
      const length = lengths.get(i)!;
      const key = `${Math.round(n.beat / EPS)}|${Math.round(length / EPS)}`;
      const g = byKey.get(key);
      if (g) g.notes.push(i);
      else byKey.set(key, { beat: n.beat, length, notes: [i], pitch: 0, voice: 0 });
    }
    const groups = [...byKey.values()];
    for (const g of groups) {
      g.pitch = g.notes.reduce((sum, i) => sum + notes[i].lane, 0) / g.notes.length;
    }
    assignVoices(groups, beatsPerBar);

    // Cut at the barlines: nothing is written across one.
    const pieces: Piece[][] = Array.from({ length: bars }, () => []);
    for (const group of groups) {
      if (group.notes.length === 0) continue;
      const end = group.beat + group.length;
      for (let t = group.beat; t < end - EPS; ) {
        const bar = Math.min(bars - 1, barOf(t));
        const stop = Math.min(end, (bar + 1) * beatsPerBar);
        pieces[bar].push({ group, beat: t, length: stop - t, first: t === group.beat });
        t = stop;
      }
    }

    for (let bar = 0; bar < bars; bar++) {
      const barStart = bar * beatsPerBar;
      const here = pieces[bar].sort((a, b) => a.beat - b.beat);
      if (here.length === 0) {
        // An empty bar is the staff's own silence, and the staff is one hand's.
        rests.push({
          staff,
          beat: barStart,
          figure: "whole",
          shift: 0,
          wholeBar: true,
          accompaniment: theirs(mine),
        });
        continue;
      }
      const used = [0, 1].filter((v) => here.some((p) => p.group.voice === v));
      // Two voices in a bar: the higher takes stems up and the lower stems
      // down, which is the whole of how a reader tells them apart.
      const mean = (v: number) => {
        const ps = here.filter((p) => p.group.voice === v);
        return ps.reduce((sum, p) => sum + p.group.pitch, 0) / ps.length;
      };
      const upper = used.length === 2 ? (mean(1) > mean(0) + EPS ? 1 : 0) : -1;
      const roleOf = (voice: number) => (upper < 0 ? 0 : voice === upper ? 1 : -1);

      const written: { role: number; pieces: Piece[]; drafts: Draft[]; rests: ScoreRest[] }[] = [];
      for (const voice of used) {
        const role = roleOf(voice);
        const mineHere = here.filter((p) => p.group.voice === voice);
        const voiceDrafts: Draft[] = [];
        // The silences around this voice's notes, within the bar.
        const silent: ScoreRest[] = [];
        const accompaniment = theirs(mineHere.flatMap((p) => p.group.notes));
        let cursor = barStart;
        const rest = (from: number, to: number) => {
          for (const r of silenceRests(from, to, beatsPerBar)) {
            silent.push({
              staff,
              beat: r.beat,
              figure: r.figure,
              shift: role * VOICE_REST_SHIFT,
              wholeBar: false,
              accompaniment,
            });
          }
        };
        for (const p of mineHere) {
          if (p.beat > cursor + EPS) rest(cursor, p.beat);
          cursor = Math.max(cursor, p.beat + p.length);
          spellLength(p.beat, p.length, beatsPerBar).forEach((s, k) => {
            const heads: ScoreHead[] = p.group.notes
              .map((note) => ({
                note,
                step: spelt[note].step + CLEF_STEP_OFFSET[clef],
                accidental: null,
                accidentalColumn: 0,
                flipped: false,
                dot: null,
                tieTo: -1,
                tieUp: false,
              }))
              .sort((a, b) => a.step - b.step || a.note - b.note);
            voiceDrafts.push({
              role,
              chord: {
                staff,
                beat: s.beat,
                figure: s.figure,
                dotted: s.dotted,
                heads,
                up: true,
                struck: p.first && k === 0,
                beam: -1,
                shifted: false,
                dotsPast: null,
              },
            });
          });
        }
        if (cursor < barStart + beatsPerBar - EPS) rest(cursor, barStart + beatsPerBar);

        // Beams, within this voice and this bar; a beam stops at a rest.
        const voiceChords = voiceDrafts.map((d) => d.chord);
        const stepsOf = (cs: readonly ScoreChord[]) => cs.flatMap((c) => c.heads.map((h) => h.step));
        for (const g of beamGroups(voiceChords, beatsPerBar, silent.map((r) => r.beat))) {
          const members = g.members.map((m) => voiceChords[m]);
          const up = role === 0 ? stemsUp(stepsOf(members)) : role > 0;
          for (const c of members) {
            c.beam = beams.length;
            c.up = up;
          }
          beams.push({ chords: [], up, ...strokesOf(members.map((c) => c.figure)) });
        }
        for (const c of voiceChords) {
          if (c.beam < 0) c.up = role === 0 ? stemsUp(stepsOf([c])) : role > 0;
        }
        written.push({ role, pieces: mineHere, drafts: voiceDrafts, rests: silent });
      }

      if (written.length === 2) {
        const [a, b] = written;
        const sounding = (w: (typeof written)[number]) =>
          w.pieces.reduce((sum, p) => sum + p.length, 0);
        // A voice that sounds for under half the bar is a visitor to it: its
        // notes are written and its silences are not, as a piano score leaves
        // them out. The other voice's rests still account for the whole bar.
        const visitor = sounding(a) < sounding(b) ? a : b;
        if (sounding(visitor) < beatsPerBar / 2 - EPS) visitor.rests = [];

        for (const [mine_, theirs] of [
          [a, b],
          [b, a],
        ] as const) {
          for (const r of mine_.rests) {
            const end = r.beat + FIGURE_BEATS[r.figure];
            const against = theirs.pieces.some(
              (p) => p.beat < end - EPS && p.beat + p.length > r.beat + EPS,
            );
            // Nothing sounding against it: the staff is silent, and the rest
            // sits where a rest always does.
            if (!against) {
              r.shift = 0;
              continue;
            }
            // Otherwise it stands clear of the other voice's notes at its beat.
            const under = theirs.drafts.find((d) => Math.abs(d.chord.beat - r.beat) < EPS);
            if (!under) continue;
            const steps = under.chord.heads.map((h) => h.step);
            const clear =
              mine_.role > 0
                ? Math.max(...steps) + REST_CLEAR - REST_STEP
                : Math.min(...steps) - REST_CLEAR - REST_STEP;
            // Whole steps of a line, so a rest that hangs from one still does.
            r.shift =
              mine_.role > 0
                ? Math.max(r.shift, Math.ceil(clear / 2) * 2)
                : Math.min(r.shift, Math.floor(clear / 2) * 2);
          }
        }
        // A silence the two share only in part is two rests, and each stands
        // on its own side: the one that ends first sat in the usual place, on
        // top of the other's longer one.
        for (const [mine_, theirs] of [
          [a, b],
          [b, a],
        ] as const) {
          for (const r of mine_.rests) {
            if (r.shift === 0 && theirs.rests.some((x) => x.shift !== 0 && x.beat === r.beat)) {
              r.shift = mine_.role * VOICE_REST_SHIFT;
            }
          }
        }
        // Both voices silent over the same stretch say so once.
        b.rests = b.rests.filter(
          (r) => !a.rests.some((x) => x.shift === 0 && r.shift === 0 && x.beat === r.beat && x.figure === r.figure),
        );
        // The lower voice steps aside where its heads would land on the upper's.
        const lower = a.role < 0 ? a : b;
        const higher = a.role < 0 ? b : a;
        for (const d of lower.drafts) {
          const over = higher.drafts.find((x) => Math.abs(x.chord.beat - d.chord.beat) < EPS);
          if (over) d.chord.shifted = collides(d.chord, over.chord, notes);
        }
      }
      for (const w of written) {
        drafts.push(...w.drafts);
        rests.push(...w.rests);
      }
    }
  });

  // In time order, upper staff first; a stable sort keeps a voice's own order.
  drafts.sort((x, y) => x.chord.beat - y.chord.beat || x.chord.staff - y.chord.staff);
  const chords = drafts.map((d) => d.chord);
  const index = new Map<ScoreChord, number>(chords.map((c, i) => [c, i]));
  for (const c of chords) if (c.beam >= 0) beams[c.beam].chords.push(index.get(c)!);

  // A note's chords in time order are its tied chain.
  const chain = new Map<number, Draft[]>();
  for (const d of drafts) {
    for (const h of d.chord.heads) {
      const list = chain.get(h.note);
      if (list) list.push(d);
      else chain.set(h.note, [d]);
    }
  }
  for (const [note, list] of chain) {
    list.forEach((d, k) => {
      const heads = d.chord.heads;
      const at = heads.findIndex((h) => h.note === note);
      const next = list[k + 1];
      heads[at].tieTo = next ? index.get(next.chord)! : -1;
      // Two voices: each curves away from the other. One: away from the stem
      // for a single note, and outwards from the middle of a chord.
      heads[at].tieUp =
        d.role !== 0 ? d.role > 0 : heads.length === 1 ? !d.chord.up : at >= heads.length / 2;
    });
  }

  for (const c of chords) {
    flipSeconds(c, notes);
    if (c.dotted) placeDots(c.heads);
  }
  chords.forEach((c, i) => {
    if (!c.shifted) return;
    const over = [chords[i - 1], chords[i + 1]].find((x) => x?.staff === c.staff && x.beat === c.beat);
    const meets = (h: ScoreHead) => h.dot !== null && c.heads.some((k) => Math.abs(k.step - h.dot!) <= 1);
    if (over?.heads.some(meets)) over.dotsPast = c.figure;
  });
  writeAccidentals(chords, spelt, o);
  const beats = [...new Set([...chords.map((c) => c.beat), ...rests.map((r) => r.beat)])].sort(
    (x, y) => x - y,
  );

  return {
    clefs: staves.clefs,
    chords,
    beams,
    rests,
    degrees: writeDegrees(chords, notes, spelt, keyFifths),
    beats,
    gap: zoomGap(beats, chords, rests, o),
    loopBeats,
  };
}

/**
 * The gap the zoom gives two staff spaces: the closest two beats anything is
 * drawn at — **except a quick note passing through, which needs only
 * `QUICK_NOTE_GAP_PX`** and so counts for that much more.
 *
 * A pair is quick when it is closer than the **pulse of its bar**: the gap
 * half the bar's time is spent in or under. A bar that runs in sixteenths
 * keeps them two spaces apart; a sixteenth passing through a bar of quavers
 * is set closer, as a printed page sets it, instead of zooming the whole
 * lesson in twice as far as the same music without it.
 *
 * And only where nothing stands between the two heads but air. An accidental
 * before the second, a dot, a flag or a head across the stem after the first,
 * a rest at either, a tie from one to the other, a voice stepped aside, or the
 * same line or space struck twice on a staff all need the room two spaces
 * gives, and keep it.
 */
function zoomGap(
  beats: readonly number[],
  chords: readonly ScoreChord[],
  rests: readonly ScoreRest[],
  o: ScoreOptions,
): number {
  const { beatsPerBar, loopBeats } = o;
  if (beats.length < 2) return 0;
  // Each beat's gap to the next thing drawn — the last one's to the first of
  // the next pass, so that every bar's time is counted.
  const next = (i: number) => (i + 1 < beats.length ? beats[i + 1] : beats[0] + loopBeats);
  const gaps = beats.map((b, i) => next(i) - b);
  const barOf = (beat: number) => Math.floor(beat / beatsPerBar + EPS);
  const inBar = new Map<number, number[]>();
  beats.forEach((b, i) => {
    const list = inBar.get(barOf(b));
    if (list) list.push(gaps[i]);
    else inBar.set(barOf(b), [gaps[i]]);
  });
  const pulse = new Map<number, number>();
  for (const [bar, list] of inBar) {
    const sorted = [...list].sort((x, y) => x - y);
    const half = sorted.reduce((sum, g) => sum + g, 0) / 2;
    let spent = 0;
    for (const g of sorted) {
      spent += g;
      if (spent >= half - EPS) {
        pulse.set(bar, g);
        break;
      }
    }
  }

  const at = new Map<number, number[]>();
  chords.forEach((c, i) => {
    const list = at.get(c.beat);
    if (list) list.push(i);
    else at.set(c.beat, [i]);
  });
  const restAt = new Set(rests.map((r) => r.beat));
  const flagged = (c: ScoreChord) => c.beam < 0 && FIGURE_BEAMS[c.figure] > 0;
  /** Nothing between the heads at `a` and the heads at `b` but air. */
  const bare = (a: number, b: number): boolean => {
    if (restAt.has(a) || restAt.has(b)) return false;
    const into = at.get(b) ?? [];
    const from = (at.get(a) ?? []).map((i) => chords[i]);
    const to = into.map((i) => chords[i]);
    const after = (c: ScoreChord) =>
      c.dotted ||
      c.shifted ||
      flagged(c) ||
      c.heads.some((h) => h.flipped || into.includes(h.tieTo));
    const before = (c: ScoreChord) =>
      c.shifted || c.heads.some((h) => h.flipped || h.accidental !== null);
    if (from.some(after) || to.some(before)) return false;
    const twice = (x: ScoreChord, y: ScoreChord) =>
      x.staff === y.staff && x.heads.some((h) => y.heads.some((k) => k.step === h.step));
    return !from.some((x) => to.some((y) => twice(x, y)));
  };

  let gap = Infinity;
  for (let i = 0; i + 1 < beats.length; i++) {
    const quick = gaps[i] < pulse.get(barOf(beats[i]))! - EPS && bare(beats[i], beats[i + 1]);
    gap = Math.min(gap, quick ? (gaps[i] * MIN_NOTE_GAP_PX) / QUICK_NOTE_GAP_PX : gaps[i]);
  }
  return gap;
}

/**
 * The degree row: what is struck at each beat, named by degree.
 *
 * The row names what is **struck**, on either staff — it is not written on
 * one — as the staff above spells it: a head on A's line with a flat is `6b`
 * and the same key written as G♯ is `5#`.
 *
 * **Each degree once.** A montuno doubles every note at the octave in both
 * hands; named note for note that is six digits on each quaver, which do not
 * fit between one quaver and the next at any size worth reading. The octave
 * is on the staff above. What the row adds is the degree, and `6 1 3` says
 * everything `6 1 3 6 1 3` did.
 */
function writeDegrees(
  chords: readonly ScoreChord[],
  notes: readonly ScoreNote[],
  spelt: readonly Spelling[],
  keyFifths: number,
): ScoreDegrees[] {
  const struck: { beat: number; notes: number[] }[] = [];
  for (const c of chords) {
    if (!c.struck) continue;
    let at = struck[struck.length - 1];
    if (!at || c.beat - at.beat > EPS) struck.push((at = { beat: c.beat, notes: [] }));
    at.notes.push(...c.heads.map((h) => h.note));
  }
  return struck.map(({ beat, notes: here }) => {
    const parts: { label: string; note: number }[] = [];
    for (const note of here.sort((a, b) => notes[a].lane - notes[b].lane || a - b)) {
      const label = degreeLabel(notes[note].lane, keyFifths, spelt[note].step);
      const named = parts.find((q) => q.label === label);
      if (!named) parts.push({ label, note });
      // Named for a note the other hand plays, and this one is the player's own.
      else if (notes[named.note].accompaniment && !notes[note].accompaniment) named.note = note;
    }
    return { beat, parts };
  });
}

/**
 * The strokes of one beam, from its members' figures.
 *
 * Every member carries the first; each further one runs between neighbours
 * that both carry it — the two semiquavers after a quaver share their second
 * stroke — and a note with no such neighbour gets a stub: forwards at the
 * start of the group, back everywhere else, which is the dotted quaver and
 * semiquaver either way round.
 */
function strokesOf(figures: readonly Figure[]): { strokes: ScoreStroke[]; depth: number } {
  const counts = figures.map((f) => FIGURE_BEAMS[f]);
  const depth = Math.max(...counts);
  const strokes: ScoreStroke[] = [];
  for (let level = 0; level < depth; level++) {
    let from = -1;
    for (let i = 0; i <= counts.length; i++) {
      const has = i < counts.length && counts[i] > level;
      if (has && from < 0) from = i;
      if (!has && from >= 0) {
        const to = i - 1;
        strokes.push({ level, from, to, stub: from < to ? 0 : from === 0 ? 1 : -1 });
        from = -1;
      }
    }
  }
  return { strokes, depth };
}

/**
 * Whether two voices' chords at one beat would print on top of each other:
 * some pair of heads on the same line or space, or on neighbouring ones.
 *
 * One case is left alone. The same pitch in both voices with the same kind of
 * head is written as **one head with two stems**, which drawing both in the
 * same place already is.
 */
function collides(lower: ScoreChord, upper: ScoreChord, notes: readonly ScoreNote[]): boolean {
  const shared = hollow(lower.figure) === hollow(upper.figure) && lower.figure !== "whole";
  return lower.heads.some((a) =>
    upper.heads.some((b) => {
      const apart = Math.abs(a.step - b.step);
      if (apart > 1) return false;
      return !(apart === 0 && shared && notes[a.note].lane === notes[b.note].lane);
    }),
  );
}

/**
 * Seconds: set every other head of a cluster on the far side of the stem.
 *
 * Walked from the end of the stem the heads are counted from — the bottom of
 * an up-stem, the top of a down-stem — so a lone second always flips the head
 * further along, and a run of three alternates. Two different notes on one
 * line (C and C♯ together) are a second for this purpose; the same note twice
 * is one head.
 */
function flipSeconds(c: ScoreChord, notes: readonly ScoreNote[]): void {
  const heads = c.up ? c.heads : [...c.heads].reverse();
  let previous: ScoreHead | null = null;
  for (const h of heads) {
    const apart = previous ? Math.abs(h.step - previous.step) : Infinity;
    const beside =
      apart === 1 || (apart === 0 && notes[h.note].lane !== notes[previous!.note].lane);
    h.flipped = beside && !previous!.flipped;
    previous = h;
  }
}

/**
 * Augmentation dots, one per head, each in a space of its own.
 *
 * A note in a space keeps its dot beside it. A note on a line takes the space
 * above — a dot on a line cannot be seen — unless a neighbour's is already
 * there, and then the space below.
 */
function placeDots(heads: ScoreHead[]): void {
  const taken = new Set<number>();
  for (const h of heads) {
    if (!isOdd(h.step)) continue;
    h.dot = taken.has(h.step) ? null : h.step;
    taken.add(h.step);
  }
  for (let i = heads.length - 1; i >= 0; i--) {
    const h = heads[i];
    if (isOdd(h.step)) continue;
    h.dot = !taken.has(h.step + 1) ? h.step + 1 : !taken.has(h.step - 1) ? h.step - 1 : null;
    if (h.dot !== null) taken.add(h.dot);
  }
}

/**
 * How far apart two accidentals must be to stand in one column, in steps: a
 * seventh. Nearer than that and their ink overlaps, so the lower one steps
 * out to the left.
 */
const ACCIDENTAL_CLEAR = 6;

/**
 * Accidentals, per staff and per bar, for the notes that are struck. A tied
 * head is the same note still sounding: it neither shows its accidental again
 * nor changes what is in force.
 *
 * Then their columns. Everything struck at one beat on one staff shares them,
 * both voices together: taken from the top note down, each accidental goes in
 * the nearest column where nothing nearer than a seventh already stands.
 */
function writeAccidentals(
  chords: readonly ScoreChord[],
  spelt: readonly { step: number; alter: number }[],
  o: ScoreOptions,
): void {
  const heads: { head: ScoreHead; bar: string }[] = [];
  for (const c of chords) {
    if (!c.struck) continue;
    const bar = `${c.staff}:${Math.floor(c.beat / o.beatsPerBar + EPS)}`;
    for (const head of c.heads) heads.push({ head, bar });
  }
  const written = barAccidentals(
    heads.map(({ head, bar }) => ({
      bar,
      step: spelt[head.note].step,
      alter: spelt[head.note].alter,
    })),
    o.keyFifths,
  );
  heads.forEach(({ head }, i) => {
    head.accidental = written[i];
  });

  const together = new Map<string, ScoreHead[]>();
  for (const c of chords) {
    const marked = c.heads.filter((h) => h.accidental !== null);
    if (marked.length === 0) continue;
    const key = `${c.staff}:${Math.round(c.beat / EPS)}`;
    together.set(key, [...(together.get(key) ?? []), ...marked]);
  }
  for (const list of together.values()) {
    const columns: number[][] = [];
    for (const h of list.sort((a, b) => b.step - a.step)) {
      let column = columns.findIndex((steps) =>
        steps.every((s) => Math.abs(s - h.step) >= ACCIDENTAL_CLEAR),
      );
      if (column < 0) column = columns.push([]) - 1;
      columns[column].push(h.step);
      h.accidentalColumn = column;
    }
  }
}

// ------------------------------------------------------------- reading it back

/**
 * The notes with a head standing between `from` and `to`, in beats of a run of
 * `passes` times round, both ends included: pass and index pairs, each once.
 *
 * **Written there, not struck there.** A long note is a head in every bar it
 * sounds through, tied to the one before, and every one of those heads is
 * inked from the note that was struck, however many bars back that was. So
 * whoever draws part of a run has to be handed that note too: a page used to
 * take only what was struck within a bar of its line, and a chord held for
 * three bars into the next line left that line's first bar blank, with not
 * even a rest in it.
 */
export function notesWritten(score: Score, from: number, to: number, passes: number): number[] {
  const out: number[] = [];
  const loop = score.loopBeats;
  if (loop <= 0) return out;
  const last = Math.min(passes - 1, Math.floor((to + EPS) / loop));
  for (let pass = Math.max(0, Math.floor((from - EPS) / loop)); pass <= last; pass++) {
    const seen = new Set<number>();
    for (const chord of score.chords) {
      const beat = pass * loop + chord.beat;
      if (beat < from - EPS) continue;
      if (beat > to + EPS) break;
      for (const h of chord.heads) {
        if (seen.has(h.note)) continue;
        seen.add(h.note);
        out.push(pass, h.note);
      }
    }
  }
  return out;
}
