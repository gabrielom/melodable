/**
 * Engraving arithmetic for the sheet view (handoff 10 §1).
 *
 * The roll draws a note's length as a translucent bar. Notation draws it as
 * the note's *shape* — a half note is visibly a half note — and that is the
 * whole reason the mode exists. This module turns a lesson's notes into the
 * pieces an engraver needs: which figure to draw, where on the staff it sits,
 * and whether it carries an accidental or ledger lines.
 *
 * Pure, per invariant 2. Nothing here knows about canvas, fonts or pixels —
 * positions come out in *diatonic steps*, and the renderer decides what a step
 * is worth in pixels.
 */

/**
 * The note shapes the font gives us, longest first — which is the order the
 * greedy rest fill has to try them in, and the one a length is spelled in.
 */
export const FIGURES = [
  "whole",
  "half",
  "quarter",
  "eighth",
  "sixteenth",
  "thirtysecond",
] as const;
export type Figure = (typeof FIGURES)[number];

/** Beats each figure is worth, undotted, in 4/4 where a quarter is 1. */
export const FIGURE_BEATS: Record<Figure, number> = {
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  sixteenth: 0.25,
  thirtysecond: 0.125,
};

/** How many beams a figure carries — its flags, when it stands alone. */
export const FIGURE_BEAMS: Record<Figure, number> = {
  whole: 0,
  half: 0,
  quarter: 0,
  eighth: 1,
  sixteenth: 2,
  thirtysecond: 3,
};

/**
 * Noto Music, measured from the glyph bounds of U+1D15D at unitsPerEm 1000 —
 * the whole note, which is a bare head with no stem to confuse the bounds.
 *
 * A notehead is exactly one staff space tall, which is what makes the first
 * number a scale factor: `fontSize = staffSpace / NOTEHEAD_EM_HEIGHT`.
 * Handoff 10 §1.3 says to measure rather than copy its offsets; these agree
 * with it, and `tests/notation.test.ts` pins them.
 */
export const NOTEHEAD_EM_HEIGHT = 0.252;
/** Notehead centre, in em above the alphabetic baseline. */
export const NOTEHEAD_EM_CENTRE = 0.134;

/**
 * Half a notehead's width, in em — and therefore where its stem attaches.
 *
 * Rasterised from the font at the drawn size: a stemmed head spans `0.0519`
 * to `0.3446em` about a centre of `0.1983`, and the stem sits at that right
 * edge. So the same number places a bare head in a chord *and* the stem beside
 * it, which is what keeps the two touching.
 *
 * Measured off the font's stemmed glyphs because the stem and flag metrics
 * (`STEM_EM_LEN`, `FLAG_EM_TIP`) are read off the same ones: a note assembled
 * from a drawn head, a drawn stem and a combining flag is the glyph's twin.
 */
export const NOTEHEAD_EM_HALF_WIDTH = 0.1464;

/**
 * The whole note, the one figure still drawn from the font's own glyph: it
 * has no stem to point, and its head is a good deal wider than a stemmed one
 * (`0.414em` against `0.293`), a difference the glyph carries and a drawn
 * ellipse would not.
 *
 * `dx` is how far right of the pen the head's **centre** sits, measured off
 * the font binary (handoff 11 §1.2 names the same figure) — the glyph is
 * drawn that far left of its beat. `halfWidth` is what anything set beside it
 * has to clear: the other note of a second, a voice stepping aside, the end
 * of a tie.
 */
export const WHOLE_NOTE = "\u{1D15D}";
export const WHOLE_NOTE_EM = { dx: 0.257, halfWidth: 0.207 } as const;

/**
 * Where an accidental's own centre sits, in em above the baseline.
 *
 * Measured the same way, from the counter — the hole the glyph encloses, which
 * is the part an engraver lines up with the note. The sharp's and the
 * natural's land on `NOTEHEAD_EM_CENTRE` to three decimal places, which is the
 * font telling us they are drawn to sit level with a notehead. The flat's does
 * not: its bowl hangs below a stem that rises out of the way, so centring it
 * like the others lifts it off its own line.
 */
/**
 * How far right of its pen an accidental's ink starts — its left bearing, the
 * same `0.05em` for all three. What stands clear of an accidental stands
 * clear of its ink.
 */
export const ACCIDENTAL_EM_BEARING = 0.05;

export const ACCIDENTAL_EM_CENTRE = {
  sharp: 0.134,
  natural: 0.134,
  flat: 0.1175,
} as const;

/** Codepoints, all verified present in the bundled Noto Music. */
export const REST_GLYPH: Record<Figure, string> = {
  whole: "\u{1D13B}",
  half: "\u{1D13C}",
  quarter: "\u{1D13D}",
  eighth: "\u{1D13E}",
  sixteenth: "\u{1D13F}",
  thirtysecond: "\u{1D140}",
};

/**
 * Where each rest glyph sits, measured off the font and seated by the rule
 * notation uses for it.
 *
 * `em` is the offset above the baseline of the part of the glyph that lands on
 * `step`, and the two differ per figure because rests are not all seated the
 * same way:
 *
 * - a **whole** rest *hangs* from the fourth line, so its **top** goes on
 *   step 6 and its half-space body drops into the space below;
 * - a **half** rest *sits* on the middle line, so its **bottom** goes on
 *   step 4 and its body rises into the same space — which is why the two are
 *   told apart by hanging against sitting and not by shape;
 * - everything shorter is **centred** on the middle line, and the font agrees:
 *   the quarter, eighth and sixteenth all measure their ink centre at
 *   `0.4995`-`0.5005em`, within a thousandth of each other.
 *
 * `dx` is the em from the pen to the ink's horizontal centre, so a rest
 * centres on its beat the way a notehead centres on its own.
 */
export const REST_SEAT: Record<Figure, { em: number; step: number; dx: number }> = {
  whole: { em: 0.512, step: 6, dx: (0.05 + 0.733) / 2 },
  half: { em: 0.244, step: 4, dx: (0.05 + 0.733) / 2 },
  quarter: { em: 0.5005, step: 4, dx: (0.051 + 0.307) / 2 },
  eighth: { em: 0.4995, step: 4, dx: (0.05 + 0.312) / 2 },
  sixteenth: { em: 0.4995, step: 4, dx: (0.05 + 0.38) / 2 },
  thirtysecond: { em: 0.4755, step: 4, dx: (0.05 + 0.451) / 2 },
};

/** A silence, drawn. `beat` is where it starts within the pattern. */
export interface Rest {
  beat: number;
  figure: Figure;
}

const REST_EPS = 1e-6;

/**
 * A silence from `from` to `to`, as the rests it is written in.
 *
 * Two rules shape the decomposition, and both are what an engraver does:
 * a rest **never crosses a barline**, and it never crosses a metrical
 * boundary coarser than itself — enforced by only ever placing a value on a
 * multiple of itself. A quaver's silence from beat 0.5 to beat 2 therefore
 * comes out as a quaver rest then a crotchet rest, which is how it is
 * printed, rather than as one dotted crotchet in the wrong place. No dotted
 * rests at all: in simple metre the pair reads better and is commoner.
 *
 * A silence covering a whole bar is a **bar rest** — one whole rest, whatever
 * the metre. In 4/4 the greedy fill arrives there anyway; in 3/4 it would
 * otherwise write a minim and a crotchet, which is wrong.
 *
 * Which stretches are silent is the score's to say (`buildScore`): silence
 * belongs to a voice on a staff, never to the system.
 */
export function silenceRests(from: number, to: number, beatsPerBar: number): Rest[] {
  const out: Rest[] = [];
  let t = from;
  while (t < to - REST_EPS) {
    const barEnd = (Math.floor(t / beatsPerBar + REST_EPS) + 1) * beatsPerBar;
    const end = Math.min(to, barEnd);
    // A whole bar of silence is one rest, whatever the metre says it is worth.
    if (Math.abs(end - t - beatsPerBar) < REST_EPS && alignedTo(t, beatsPerBar)) {
      out.push({ beat: t, figure: "whole" });
    } else {
      fillBar(t, end, out);
    }
    t = end;
  }
  return out;
}

/** Largest value that both fits and may legally start here, until it is full. */
function fillBar(from: number, to: number, out: Rest[]): void {
  let t = from;
  while (t < to - REST_EPS) {
    const left = to - t;
    const figure = FIGURES.find(
      (f) => FIGURE_BEATS[f] <= left + REST_EPS && alignedTo(t, FIGURE_BEATS[f]),
    );
    // Nothing fits only for a length no undotted figure can spell — a tuplet.
    // Drawing the nearest one would be a lie about the rhythm, so draw none.
    if (figure === undefined) return;
    out.push({ beat: t, figure });
    t += FIGURE_BEATS[figure];
  }
}

/** Whether `t` sits on a multiple of `v` — what keeps a rest off the offbeat. */
function alignedTo(t: number, v: number): boolean {
  const k = t / v;
  return Math.abs(k - Math.round(k)) < 1e-6;
}

export const CLEF_TREBLE = "\u{1D11E}";
/** The F clef, for the bass staff of a grand staff. Its dots straddle F3. */
export const CLEF_BASS = "\u{1D122}";
/** The brace that joins the two staves of a grand staff at the left. */
export const BRACE = "\u{1D114}";
export const ACCIDENTAL = { sharp: "♯", flat: "♭", natural: "♮" } as const;

/**
 * The **combining** flags, indexed by how many the figure carries.
 *
 * These are what make a stem-down note drawable at all. The font's composed
 * figures (U+1D15E and on) are stem-**up** only, so for years every note on
 * the staff pointed up whatever its position — which is the single thing that
 * most made the trainer's staff not look like engraved music. Nothing is
 * drawn from them any more: a note is a head, a stem and one of these. They
 * have no advance width and are drawn to hang off a stem whose tip is at
 * `FLAG_EM_TIP`; for a down-stem the same glyph is mirrored about the tip,
 * which is how it curls the right way.
 */
export const FLAG = ["", "\u{1D16E}", "\u{1D16F}", "\u{1D170}"] as const;

/**
 * A stem's length from the notehead's centre, and where a flag meets its tip —
 * both in em, both read off the composed quarter and eighth rather than
 * chosen.
 *
 * The quarter's ink stops at `1.009em` above the baseline and the notehead's
 * centre sits at `NOTEHEAD_EM_CENTRE`, so the font's own stem is the
 * difference: `0.875em`, or 3.47 staff spaces, which is the 3.5 every
 * engraving manual asks for. The drawn stems used a flat 32px — under two
 * spaces — so a chord's stem was little over half the length of the stem on
 * the single note beside it. One number now, and the assembled note is the
 * glyph's twin.
 */
export const FLAG_EM_TIP = 1.009;
export const STEM_EM_LEN = FLAG_EM_TIP - NOTEHEAD_EM_CENTRE;

/** That stem in staff spaces: 3.47. */
const STEM_SPACES = STEM_EM_LEN / NOTEHEAD_EM_HEIGHT;
/** A stem pointing away from the staff loses this much for every step its nearest head is past the middle line. */
const STEM_SHORTER = 0.25;
/** And never comes to less than this. */
const STEM_LEAST = 2.5;
/** The stem left clear between the nearest head and the innermost beam of a stack, at the least. */
const STEM_CLEAR = 1;
/** How far down its stem a flag hangs, in staff spaces from the tip, by how many there are: the font's ink. */
const FLAG_SPACES = [0, 3.01, 3.26, 3.26] as const;

/**
 * Where each clef's own reference line sits above its baseline, in em.
 *
 * The treble's is the notehead centre, which is what the font seats every
 * glyph by. The bass clef's is **measured off its two dots**: they straddle
 * the F line, their centres sit at `0.7545` and `0.5345em`, and the line is
 * the midpoint. Guessing the notehead centre for it too would have put the
 * clef half a staff out.
 */
export const CLEF_REF_EM = { treble: NOTEHEAD_EM_CENTRE, bass: 0.6445 } as const;

/**
 * How far each clef's ink reaches right of the pen, in em. The key signature
 * starts clear of whichever clefs are drawn, so these are what decide it —
 * and the two are **not** the same, which is why a grand staff's signature
 * sits a few pixels further right than a lone treble's.
 */
export const CLEF_INK_EM = { treble: 0.661, bass: 0.742 } as const;

/**
 * The brace's ink, in em about its pen. Both numbers earn their keep.
 *
 * Vertically it fills the em box exactly — `0.0` to `1.0` about the baseline —
 * so drawn at font size `span` on a baseline at the system's bottom it lands
 * on both staves' outer lines with no fudge at either end.
 *
 * Horizontally, `x0` is the **left bearing**, and it is the easy one to drop:
 * the ink is `0.161em` wide but sits `0.05em` right of the pen, so budgeting
 * the width alone after the pen position puts whatever comes next — the
 * system rule, then the clef — straight through the brace.
 */
export const BRACE_INK_EM = { x0: 0.05, x1: 0.211, top: 1, bottom: 0 } as const;

export interface Engraved {
  figure: Figure;
  /** A dot adds half the value again. */
  dotted: boolean;
}

/**
 * The figure that best represents `beats`.
 *
 * Notation cannot draw an arbitrary length, so this picks the nearest thing it
 * *can* draw rather than refusing. A lesson's written durations are already
 * musical values in practice, and a note whose length is nothing recognisable
 * still has to appear somewhere — silently dropping it would be worse than
 * drawing it a shade wrong.
 *
 * Zero-length notes (every pad lesson: a drum has decayed before you could let
 * go) come back as a quarter, which is the neutral "a note happens here".
 */
export function figureFor(beats: number): Engraved {
  if (!Number.isFinite(beats) || beats <= 0) return { figure: "quarter", dotted: false };

  let best: Engraved = { figure: "thirtysecond", dotted: false };
  let bestErr = Infinity;
  for (const figure of FIGURES) {
    for (const dotted of [false, true]) {
      const value = FIGURE_BEATS[figure] * (dotted ? 1.5 : 1);
      // Relative error, so a whole note is not favoured just for being large.
      const err = Math.abs(Math.log(beats / value));
      if (err < bestErr - 1e-9) {
        bestErr = err;
        best = { figure, dotted };
      }
    }
  }
  return best;
}

/** Beats a figure is worth once its dot is counted. */
export function beatsOf(e: Engraved): number {
  return FIGURE_BEATS[e.figure] * (e.dotted ? 1.5 : 1);
}

/**
 * Where a tie starts and how long it is, in the air between the head it
 * leaves (`from`, that head's far edge, or its dots') and the head it is held
 * on to (`to`, the near edge). With room it stands `gap` clear of both, as
 * it always has.
 *
 * **A tie is never left out for want of room.** It used to be, under three
 * gaps of air: a note held on then read as a note struck again, which is a
 * different rhythm. The scrolling staff and a page spaced by time never set
 * two tied notes that close; a line set as printed does, where its rooms have
 * shrunk to their ink, and a line closed up to its pane closes further. So
 * the clearances give way first, the tie keeping its least length between
 * the two; and with less air than that it is as long as the air. Null only
 * where the heads leave none.
 *
 * **Its least length is its two clearances together**, `2 * gap`: a third of
 * a staff space at the staff's own 3px, and under that a tie is a speck. A
 * tie that kept only one gap was a tick 4px long between two full
 * clearances on a line closed up to its pane (seen in the browser); the
 * same air draws it half as long again, nearer its heads. Under its least
 * length of air it fills the air and touches both heads.
 *
 * No lesson there is sets a tied pair that close on the scrolling staff or
 * on a page by time (their closest leaves 13.8px, and the rule changes
 * under 12), nor on a step written out by time in a pane of 258px or more.
 * It is not a rule of printed lines alone, though: a by-time step in a
 * narrower pane, and a clip whose tied pair stands closer by time (a head
 * across the stem tied to a plain one), are drawn by it too.
 */
export function tieSpan(from: number, to: number, gap: number): { x0: number; w: number } | null {
  const least = 2 * gap;
  const x0 = from + gap;
  const w = to - gap - x0;
  if (w >= least) return { x0, w };
  const air = to - from;
  if (air <= 0) return null;
  const length = Math.min(least, air);
  return { x0: from + (air - length) / 2, w: length };
}

// ------------------------------------------------------------------- pitch

/** The white key each pitch class is, or is the sharp of: C C♯ D D♯ E F F♯ G G♯ A A♯ B. */
const WHITE_KEY = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6] as const;

/**
 * The staff's bottom line in the treble clef is E4 (MIDI 64). Positions are
 * counted from there in **diatonic steps** — one step is half a space, so the
 * five lines are at steps 0, 2, 4, 6, 8.
 */
const BOTTOM_LINE_DIATONIC = 30; // E4: octave 4 × 7 + E's index 2

/** The middle line, which is what decides a stem's direction. */
export const MIDDLE_LINE_STEP = 4;

/**
 * Which way the stems go for a set of notes sharing one — a chord, or every
 * note under one beam.
 *
 * The rule notation has always used: a note **below** the middle line takes
 * its stem up, one on or above it takes it down, so the stem stays inside the
 * staff instead of running off the page. What decides a group is the note
 * **furthest from the middle line**; if the extremes are equally far, the
 * stem goes down, which is the convention for the ambiguous case.
 *
 * Steps are the notes' positions on **their own staff** — on a grand staff
 * each hand answers for itself, which is exactly why a two-hand strike must
 * not be one column.
 */
export function stemsUp(steps: readonly number[]): boolean {
  if (steps.length === 0) return true;
  let furthest = 0;
  for (const s of steps) furthest = Math.max(furthest, Math.abs(s - MIDDLE_LINE_STEP));
  return steps.every((s) => Math.abs(s - MIDDLE_LINE_STEP) < furthest || s < MIDDLE_LINE_STEP);
}

/**
 * Where a stem ends: a step on its own staff, for the heads on it — one, a
 * chord's, or every head under one beam, all of which end on one line.
 *
 * **It is measured from the head nearest the tip**, the last one it passes:
 * a full stem beyond that one, however many heads it went by on the way. That
 * is the printed page's rule, measured on every chord of the Lavoe
 * transcription at 600dpi: crotchets, flags and beams alike end 3.5 spaces
 * past their nearest head. For three months this was measured from the head
 * the stem *starts* at instead, on the reading that the page did, and every
 * chord's stem was short by the chord's own span: a sixth had one space of
 * stem left past its last head, and a flag is three spaces tall, so it was
 * drawn through the heads it belonged to.
 *
 * **Pointing away from the staff, a stem is shorter**: a quarter of a space
 * for every step its nearest head is past the middle line on the side the
 * stem points to. The page again (a down-stem from A4 is 3.25 spaces and one
 * from G4 is 2.98), and it is what keeps one hand's stems out of the other
 * hand's staff. A flag still has to hang on it: beside the heads of an
 * up-stem, which may come down to the flag's own height, and back up into
 * them on a down-stem, which therefore keeps its full length, and the little
 * more by which two flags reach further up than one.
 *
 * Two things can still make it longer. A stack of beams (`stack`, in spaces)
 * sits inside the tip, and what is left between it and the nearest head must
 * read as stem. And a stem from far outside the staff **reaches the middle
 * line**, as every engraved one does: a note four ledger lines up whose stem
 * ended above the staff would belong to nothing.
 */
export function stemTip(
  steps: readonly number[],
  up: boolean,
  o: { stack?: number; flags?: number } = {},
): number {
  // Counted along the stem, so the two directions are one rule.
  const along = up ? 1 : -1;
  const nearest = up ? Math.max(...steps) : Math.min(...steps);
  const past = Math.max(0, (nearest - MIDDLE_LINE_STEP) * along);
  const flags = o.flags ?? 0;
  const least =
    flags === 0
      ? STEM_LEAST
      : up
        ? FLAG_SPACES[flags]
        : STEM_SPACES + (FLAG_SPACES[flags] - FLAG_SPACES[1]);
  const length = Math.max(least, STEM_SPACES - past * STEM_SHORTER);
  const tip = nearest * along + 2 * Math.max(length, STEM_CLEAR + (o.stack ?? 0));
  return Math.max(tip, MIDDLE_LINE_STEP * along) * along;
}

/**
 * Diatonic step of `pitch` above the bottom staff line; negative is below.
 *
 * With no key: a black key is read as the sharp of the white key under it.
 * That is right for asking roughly where a pitch sits — how many ledger lines
 * a part would need — and for nothing that is drawn; what is drawn is
 * `spell`'s, which knows the key.
 */
export function staffStep(pitch: number): number {
  const octave = Math.floor(pitch / 12) - 1;
  return octave * 7 + WHITE_KEY[((pitch % 12) + 12) % 12] - BOTTOM_LINE_DIATONIC;
}

/** The two clefs a keyboard part is written in. */
export type Clef = "treble" | "bass";

/**
 * What to add to a step to read it on a staff in each clef.
 *
 * Positions everywhere in this module are diatonic steps above the **treble**
 * staff's bottom line, E4. The bass staff's own bottom line is G2, twelve
 * steps below that — so one `spell` answers for either clef, and a note on a
 * bass staff sits `step + 12` above its own bottom line. Everything that is
 * about a note's place *on its staff* — ledger lines, which way its stem
 * points, where a rest sits — is asked in those local steps.
 *
 * The two staves of a grand staff are *not* diatonically continuous on the
 * page, and must not be: engraving separates them by far more than the four
 * steps between E4 and A3, which is why each note is placed against its own
 * staff rather than on one long ladder.
 */
export const CLEF_STEP_OFFSET: Record<Clef, number> = { treble: 0, bass: 12 };

/**
 * A signature's accidentals as the bass clef writes them.
 *
 * Two steps lower than the treble's, which is the whole of the difference:
 * the F♯ that sits on the treble's top line sits on the bass's fourth line,
 * and every other accidental follows it down by the same third.
 */
export function bassSignatureMarks(fifths: number): SignatureMark[] {
  return signatureMarks(fifths).map((m) => ({ ...m, step: m.step - 2 }));
}

// --------------------------------------------------------- key signatures

/** Semitones above C for the seven letters, C D E F G A B. */
export const LETTER_SEMITONE = [0, 2, 4, 5, 7, 9, 11] as const;
/** Their names, in the same order. */
export const LETTER_NAME = ["C", "D", "E", "F", "G", "A", "B"] as const;

/**
 * The order accidentals join a signature — F C G D A E B for sharps, and the
 * same list backwards for flats. This is not a style choice: it is what makes
 * each signature a run of consecutive fifths, so every scale degree is
 * spelled on its own letter.
 */
const SHARP_LETTERS = [3, 0, 4, 1, 5, 2, 6] as const;
const FLAT_LETTERS = [6, 2, 5, 1, 4, 0, 3] as const;

/**
 * Where each accidental of a signature is written, as a diatonic step above
 * the bottom line (E4). These are the engraved positions, not derived ones:
 * the shape a signature makes on the staff is fixed by convention, and a
 * reader recognises four sharps by that shape before reading any of them.
 *
 * Treble: F♯ on the top line, C♯ in the third space, G♯ above the staff, and
 * so on down the list.
 */
const SHARP_STEPS = [8, 5, 9, 6, 3, 7, 4] as const;
const FLAT_STEPS = [4, 7, 3, 6, 2, 5, 1] as const;

/** The most accidentals a signature can carry. */
export const MAX_FIFTHS = 7;

export interface SignatureMark {
  /** Diatonic step above the bottom staff line. */
  step: number;
  accidental: "sharp" | "flat";
}

/**
 * The accidentals of a signature, in the order they are written.
 *
 * `fifths` is the signature's place on the circle: +4 is four sharps (E major
 * or C♯ minor), −2 is two flats, 0 is none. The signature names a *pair* of
 * keys, major and its relative minor, and the app never has to choose between
 * them — what is drawn is the same either way.
 */
export function signatureMarks(fifths: number): SignatureMark[] {
  const n = Math.min(MAX_FIFTHS, Math.abs(Math.trunc(fifths)));
  const steps = fifths >= 0 ? SHARP_STEPS : FLAT_STEPS;
  const accidental = fifths >= 0 ? "sharp" : "flat";
  return Array.from({ length: n }, (_, i) => ({ step: steps[i], accidental }));
}

/** Semitone shift the signature applies to each letter, C..B. */
export function signatureAlters(fifths: number): number[] {
  const out = [0, 0, 0, 0, 0, 0, 0];
  const n = Math.min(MAX_FIFTHS, Math.abs(Math.trunc(fifths)));
  const letters = fifths >= 0 ? SHARP_LETTERS : FLAT_LETTERS;
  for (let i = 0; i < n; i++) out[letters[i]] += fifths >= 0 ? 1 : -1;
  return out;
}

export interface Spelling {
  /** Diatonic step above the bottom staff line — which line or space. */
  step: number;
  /** What to draw before the notehead, or null when the signature covers it. */
  accidental: "sharp" | "flat" | "natural" | null;
  /** The written letter's alteration in semitones: −1 flat, 0 natural, +1 sharp. */
  alter: number;
}

/** A letter, C to B as 0 to 6, and how it is altered: −1 flat, 0 natural, +1 sharp. */
export interface Written {
  letter: number;
  alter: number;
}

/**
 * Where a written note sits on the **line of fifths** — … B♭ F C G D A E B F♯
 * C♯ … with C at 0, a flat seven steps down and a sharp seven up.
 *
 * It is the one measure on which a harmony's notes sit close together: a
 * triad spans four steps, a seventh chord six, a whole key seven. The two
 * ways of writing a black key are twelve steps apart on it, which is what
 * lets the notes around one say which is meant (`spellNotes`).
 */
const LETTER_FIFTHS = [0, 2, 4, -1, 1, 3, 5] as const;
export function fifthsOf(w: Written): number {
  return LETTER_FIFTHS[w.letter] + 7 * w.alter;
}

const mod12 = (n: number): number => ((n % 12) + 12) % 12;

/**
 * The ways a pitch can be written in a key, with one accidental at most.
 *
 * In the key there is one: its own letter, as the signature has it. Outside
 * it there are two — the scale note below **raised**, or the one above
 * **lowered** — and one of them can be missing where it would take a double
 * accidental (the tonic of F♯ major, raised, is F𝄪). Never both: a signature
 * is all sharps or all flats.
 */
export function writingsOf(
  pitch: number,
  fifths: number,
): { inKey: Written | null; raised: Written | null; lowered: Written | null } {
  const alters = signatureAlters(fifths);
  const pc = mod12(pitch);
  const find = (shift: number): Written | null => {
    for (let letter = 0; letter < 7; letter++) {
      const alter = alters[letter] + shift;
      if (Math.abs(alter) <= 1 && mod12(LETTER_SEMITONE[letter] + alter) === pc) {
        return { letter, alter };
      }
    }
    return null;
  };
  const inKey = find(0);
  return inKey
    ? { inKey, raised: null, lowered: null }
    : { inKey: null, raised: find(1), lowered: find(-1) };
}

/** `pitch`, written as `w`: its line or space, and the accidental that takes in this key. */
export function spellAs(pitch: number, w: Written, fifths: number): Spelling {
  const inSignature = signatureAlters(fifths)[w.letter];
  return {
    // Exact: the octave that puts this letter, so altered, on this pitch — so
    // B♯ and C♭ land on the letter they are written with, not the one they
    // sound like.
    step:
      ((pitch - w.alter - LETTER_SEMITONE[w.letter]) / 12 - 1) * 7 + w.letter - BOTTOM_LINE_DIATONIC,
    accidental:
      w.alter === inSignature ? null : w.alter === 0 ? "natural" : w.alter > 0 ? "sharp" : "flat",
    alter: w.alter,
  };
}

/**
 * Which of the five notes outside a major key are written **raised** when
 * nothing around them says, as semitones above the tonic: ♯1, ♯4 and ♯5. The
 * other two are lowered: ♭3 and ♭7.
 *
 * These are the notes a key reaches for most. ♯4 is the leading note of the
 * dominant and ♭7 belongs to the subdominant's — the two nearest keys, and
 * the two nearest notes on the line of fifths. ♯5 is the leading note of the
 * relative minor, which shares the signature (`LEADING_NOTE_COST` charges it
 * half for the same reason). ♯1 is the third of the chord that leads to ii,
 * and ♭3 is the blue third. The same five in every key, which is also what
 * keeps a degree's name from changing with the signature it is read in.
 */
const RAISED_DEGREES: ReadonlySet<number> = new Set([1, 6, 8]);

/** Whether a note outside the key is written raised by default — see `RAISED_DEGREES`. */
export function raisedByDefault(pitch: number, fifths: number): boolean {
  return RAISED_DEGREES.has(mod12(pitch - fifths * 7));
}

/**
 * Where `pitch` is written on the staff in a given key, and what accidental it
 * needs there — **on its own**, with nothing known about the music around it.
 *
 * The signature does the work: a note the signature already alters is drawn
 * bare, and one outside the key is written as the scale note below it raised
 * or the one above it lowered, whichever that degree usually is
 * (`RAISED_DEGREES`). The accidental then follows from the signature — a
 * raised note is a sharp, or a natural where the signature had flattened it.
 *
 * It used to be "sharps in a sharp key, flats in a flat one", with C counted
 * as sharp. That wrote the B♭ of every C7 in C major as A♯, and the leading
 * note of D minor as D♭.
 *
 * This is the answer for a label that stands for a pitch wherever it occurs —
 * a key on the keyboard, a degree in the roll. The staff asks `spellNotes`,
 * which reads the music and falls back to this.
 */
export function spell(pitch: number, fifths: number): Spelling {
  const w = writingsOf(pitch, fifths);
  if (w.inKey) return spellAs(pitch, w.inKey, fifths);
  const first = raisedByDefault(pitch, fifths) ? w.raised : w.lowered;
  return spellAs(pitch, (first ?? w.raised ?? w.lowered)!, fifths);
}

/**
 * A written note's name as a label sets it: the letter and its mark — "Eb",
 * "F#" — and the octave when asked, "Eb4".
 *
 * ASCII `#`/`b` rather than the music glyphs, for the reason `degreeLabel`
 * gives: these sit in the mono face beside digits and have to measure the
 * same. The octave is the **written letter's**, so the C♭ a semitone under
 * middle C is `Cb4` and not `Cb3` — scientific pitch notation counts the
 * letter, and that is the line the note is drawn on.
 */
export function nameOf(s: Pick<Spelling, "step" | "alter">, octave = false): string {
  const at = s.step + BOTTOM_LINE_DIATONIC;
  const mark = s.alter > 0 ? "#" : s.alter < 0 ? "b" : "";
  return `${LETTER_NAME[((at % 7) + 7) % 7]}${mark}${octave ? Math.floor(at / 7) : ""}`;
}

/**
 * What the key that plays `pitch` is called in a piece in this key: "Eb4" in
 * three flats, where a bare MIDI number can only be called "D#4" (`noteName`,
 * which is still what the MIDI monitor and the import sheet say — they show
 * what a device sent, before there is a key to read it in).
 *
 * `written` is how the music writes that note, where something has read it
 * (`commonSpellings`); without it the key's own habit answers (`spell`).
 *
 * **A white key keeps its own letter whatever is written on it.** This names
 * a key — on the keyboard, under a lane of the summary, at the ends of a
 * range — and the F key is F, also in the bar that writes the note on it as
 * E♯. A note drawn in the roll or on the staff says E♯; the key under it
 * says which one that is. It also keeps a range from reading "B#3 to G5".
 */
export function noteNameIn(
  pitch: number,
  fifths: number,
  written: Pick<Spelling, "step" | "alter"> = spell(pitch, fifths),
): string {
  const white = (LETTER_SEMITONE as readonly number[]).includes(mod12(pitch));
  return nameOf(white ? { step: staffStep(pitch), alter: 0 } : written, true);
}

/** One written note, for `barAccidentals`: where it is and how it is altered. */
export interface WrittenNote {
  /**
   * The bar it is in, on its own staff — anything that is equal for two notes
   * exactly when they share both. An accidental lasts to the end of its bar
   * and belongs to one staff.
   */
  bar: string | number;
  /** Its line or space (`Spelling.step`). */
  step: number;
  /** Its alteration (`Spelling.alter`). */
  alter: number;
}

/**
 * Which accidentals a run of notes actually needs drawn, as a score writes
 * them: **an accidental lasts until the barline**, on the line or space it was
 * written on and in that staff only.
 *
 * `spell` answers for one note against the signature alone, so every B♮ of a
 * bar in C minor came out wearing its own natural sign — the second, the
 * third, every chord of the Lavoe transcription's G7 bar — where the printed
 * score marks the first and lets it stand. So this walks the notes in order
 * and keeps, per bar and staff position, the alteration in force: the key's to
 * begin with, then the last one written. A note matching it is drawn bare;
 * one that differs draws its own, a natural when it returns to the plain
 * letter. Each bar starts over from the signature, which is why the next bar's
 * first B♮ is marked again, as the score marks it.
 *
 * `notes` must be in time order (a chord's notes together, in any order).
 */
export function barAccidentals(
  notes: readonly WrittenNote[],
  fifths: number,
): ("sharp" | "flat" | "natural" | null)[] {
  const alters = signatureAlters(fifths);
  const inForce = new Map<string, number>();
  return notes.map((n) => {
    const key = `${n.bar}|${n.step}`;
    const letter = (((n.step + BOTTOM_LINE_DIATONIC) % 7) + 7) % 7;
    const current = inForce.get(key) ?? alters[letter];
    inForce.set(key, n.alter);
    if (n.alter === current) return null;
    return n.alter === 0 ? "natural" : n.alter > 0 ? "sharp" : "flat";
  });
}

// --------------------------------------------------------- scale degrees

/**
 * Which letter the key's tonic is written on.
 *
 * The circle of fifths steps four letters at a time — C G D A E B F — so the
 * tonic's letter is the signature's own position times four. That holds in
 * both directions, which is why flats need no separate table.
 */
export function tonicLetter(fifths: number): number {
  return (((Math.trunc(fifths) * 4) % 7) + 7) % 7;
}

export interface Degree {
  /** Scale degree, 1..7 — the tonic is 1. */
  degree: number;
  /** Semitones off that degree: 0 diatonic, +1 raised, −1 lowered. */
  alter: number;
}

/**
 * `pitch` as a scale degree in a key — Hooktheory's move, and the whole point
 * of degree mode: what the note *does* rather than what it is called.
 *
 * The letter comes from `spell`, so the two labellings can never disagree
 * about which line a note is on. The alteration is **not** the notation
 * accidental: it is measured against the scale's own version of that degree.
 * In E major an F♮ is written with a natural sign, but it is `♭2` — the
 * signature's F♯ is what degree 2 is, and this note is a semitone under it.
 */
export function degreeOf(pitch: number, fifths: number): Degree {
  return degreeAt(spell(pitch, fifths).step, pitch, fifths);
}

/**
 * The same, for a note already written on line or space `step` — the sheet's
 * degree row names each head as the staff above it spells it, so a note the
 * music made an A♭ is `♭6` under it and never `♯5`.
 */
export function degreeAt(step: number, pitch: number, fifths: number): Degree {
  const alters = signatureAlters(fifths);
  const letter = (((step + BOTTOM_LINE_DIATONIC) % 7) + 7) % 7;
  const scalePc = (((LETTER_SEMITONE[letter] + alters[letter]) % 12) + 12) % 12;
  const pc = ((pitch % 12) + 12) % 12;
  // Wrapped into (−6, 6] so a degree at the octave boundary is not read as
  // eleven semitones away from itself.
  const alter = ((((pc - scalePc + 18) % 12) + 12) % 12) - 6;
  return { degree: (((letter - tonicLetter(fifths)) % 7) + 7) % 7 + 1, alter };
}

/**
 * The digit on a white key in the keyboard's degree column.
 *
 * The column is the scale counted along the white keys, so a white key that is
 * not in the key still carries **its own letter's** degree: in E major the F
 * key is the 2 the F♯ beside it is, lowered. Asking `spell` instead names a
 * note, not a key — it calls that F an E♯, the raised 1 — and the column would
 * count 1 1 3 4 5 5 7. Only a white key the scale itself reaches under another
 * letter takes that letter's digit: the F key of F♯ major is E♯, the 7.
 */
export function whiteKeyDegree(pitch: number, fifths: number): number {
  const inKey = writingsOf(pitch, fifths).inKey;
  const step = inKey ? spellAs(pitch, inKey, fifths).step : staffStep(pitch);
  return degreeAt(step, pitch, fifths).degree;
}

/**
 * A degree as the roll writes it inside a notehead: the digit, then its mark.
 *
 * Digit-then-mark, matching `C♯` — the accidental is a qualifier on the
 * degree, not its equal (handoff 11 §1.1). ASCII `#`/`b` rather than the music
 * glyphs, because this is set in the same mono face as the letters it
 * replaces and has to measure the same.
 *
 * `step` is the line or space the note is already written on, where a staff
 * has decided that (`degreeAt`); without it the note is spelled on its own.
 */
export function degreeLabel(pitch: number, fifths: number, step?: number): string {
  const { degree, alter } =
    step === undefined ? degreeOf(pitch, fifths) : degreeAt(step, pitch, fifths);
  return `${degree}${alter > 0 ? "#" : alter < 0 ? "b" : ""}`;
}

/** Tonic names by signature, for the bar's key chip. Majors, which is the
 *  name a signature is usually called by; the relative minor shares it. */
const TONIC_NAME: readonly string[] = [
  "Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F",
  "C",
  "G", "D", "A", "E", "B", "F#", "C#",
];

/** The key a signature names, as the chip writes it — "C maj", "E maj". */
export function keyName(fifths: number): string {
  const i = Math.max(-MAX_FIFTHS, Math.min(MAX_FIFTHS, Math.trunc(fifths))) + MAX_FIFTHS;
  return `${TONIC_NAME[i]} maj`;
}

/**
 * What the leading note of a signature's minor key costs, against 1 for any
 * other note outside the scale.
 *
 * A signature names a major key and its relative minor, and a piece in the
 * minor raises its seventh as a matter of course — the B♮ of every G7 in C
 * minor. That is the one accidental a signature expects to see, so it is
 * charged at half. At full price the three flats of C minor only beat the two
 * of B♭ major if the music happens to use A♭, and a montuno vamping on Cm,
 * B♭ and G7 does not: it was written a flat short of its own printed score,
 * with every A a reader of that score would expect flattened left to chance.
 * At nothing it would be worse the other way — a bare E major triad is the
 * dominant of A minor, and would be written with no signature and a sharp on
 * every G.
 */
const LEADING_NOTE_COST = 0.5;

/**
 * The key signature that suits a set of pitches.
 *
 * Chosen by the only measure that matters on the page: how many accidentals
 * the reader would have to be shown. Every candidate signature is costed as
 * the number of *notes* — not pitch classes, so a passing chromatic does not
 * outvote a tonic — that fall outside its scale, the minor's leading note
 * counting for half (`LEADING_NOTE_COST`), and the cheapest wins. A tie goes
 * to the simpler signature, so a fragment that fits several keys equally is
 * written in the plainest of them rather than an arbitrary one.
 *
 * Major and relative minor share a signature, so there is no mode to guess.
 */
export function keySignatureFor(pitches: readonly number[]): number {
  if (pitches.length === 0) return 0;

  const count = new Array(12).fill(0) as number[];
  for (const p of pitches) count[((p % 12) + 12) % 12]++;

  let best = 0;
  let bestCost = Infinity;
  // Sharps before flats at equal cost and equal size: a tie between the two is
  // a coin toss, and this repertoire is written sharp.
  for (const fifths of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7]) {
    const alters = signatureAlters(fifths);
    const price = new Array(12).fill(1) as number[];
    for (let l = 0; l < 7; l++) price[(((LETTER_SEMITONE[l] + alters[l]) % 12) + 12) % 12] = 0;
    // The relative minor's tonic is the major's sixth degree; its leading note
    // is the semitone under that.
    const major = (((fifths * 7) % 12) + 12) % 12;
    price[(major + 8) % 12] = LEADING_NOTE_COST;

    let cost = 0;
    for (let pc = 0; pc < 12; pc++) cost += price[pc] * count[pc];
    if (cost < bestCost - 1e-9) {
      bestCost = cost;
      best = fifths;
    }
  }
  return best;
}

/**
 * Ledger line positions for a note at `step`, as diatonic steps.
 *
 * Lines sit on even steps, so a note in a space between two ledgers still gets
 * the ledger below (or above) it — C4 at step −2 takes one, B3 at −3 takes the
 * same one.
 */
export function ledgerSteps(step: number): number[] {
  const out: number[] = [];
  if (step < 0) {
    for (let s = -2; s >= step; s -= 2) out.push(s);
  } else if (step > 8) {
    for (let s = 10; s <= step; s += 2) out.push(s);
  }
  return out;
}

// ------------------------------------------------------------------ beams

export interface BeamGroup {
  /** Indices into the array handed in, in time order. */
  members: number[];
  /** Beams shared by the whole group — the least any member carries. */
  beams: number;
}

/** What `beamGroups` needs to know about a note. */
export interface BeamCandidate {
  /** Beats from the start of the pattern — the note's *written* position. */
  beat: number;
  figure: Figure;
}

/**
 * Which runs of short notes are beamed together.
 *
 * Beamed within a beat — that is what makes a bar's pulse readable — and then
 * plain eighths are joined on to the half-bar, as print beams a running
 * passage (`joinEighths`). Anything a quarter or longer breaks a group,
 * because it carries no beam to share.
 *
 * A lone eighth is left out — it wears a flag instead.
 *
 * `notes` is one voice's figures in time order, tied continuations included,
 * and `restBeats` where that voice's rests start: a beam stops at a silence.
 */
export function beamGroups(
  notes: readonly BeamCandidate[],
  beatsPerBar: number,
  restBeats: readonly number[] = [],
): BeamGroup[] {
  const groups: BeamGroup[] = [];
  let run: number[] = [];
  let runBeat = -1;

  // A run of one is kept this far so `joinEighths` can still pair it with the
  // next beat's; what cannot be beamed to anything is dropped at the end.
  const flush = () => {
    if (run.length > 0) {
      groups.push({
        members: run,
        beams: Math.min(...run.map((i) => FIGURE_BEAMS[notes[i].figure])),
      });
    }
    run = [];
  };

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const beams = FIGURE_BEAMS[n.figure];
    if (beams === 0) {
      flush();
      continue;
    }
    // Which beat this note falls in; a new beat starts a new group.
    const beatIndex = Math.floor(n.beat + 1e-9);
    // A silence ends a beam. The printed score breaks its beam either side of
    // a quaver rest rather than carrying one over the top of it, and a beam
    // spanning a rest reads as a run of notes that is not there.
    const prev = run.length > 0 ? notes[run[run.length - 1]] : undefined;
    const rested =
      prev !== undefined && restBeats.some((r) => r > prev.beat + 1e-9 && r < n.beat - 1e-9);
    if (run.length > 0 && (beatIndex !== runBeat || rested)) flush();
    if (run.length === 0) runBeat = beatIndex;
    run.push(i);
  }
  flush();
  // A lone note has no beam — it wears a flag instead.
  return joinEighths(groups, notes, beatsPerBar, restBeats).filter((g) => g.members.length > 1);
}

/** How many beats a run of plain eighths may beam across. */
const BEAM_SPAN_BEATS = 2;

/**
 * Join per-beat groups of plain eighths that fill the same half-bar.
 *
 * Beaming by the beat is correct and is what the groups above are built on,
 * but a running quaver passage engraved that way comes out as a row of
 * two-note groups, and printed music beams it in fours. Both are right; the
 * four is what a reader expects and what every piano part this was checked
 * against does.
 *
 * Deliberately a pass over the finished groups rather than a wider unit in
 * the loop. Only **plain eighths** merge, so a sixteenth keeps its group on
 * the beat where the eye needs the subdivision, and a broken group — a dotted
 * eighth against a sixteenth, the case the beam stubs exist for — is never
 * swept into a longer beam. And only in a metre the half-bar divides, so 3/4
 * stays on the beat.
 */
function joinEighths(
  groups: BeamGroup[],
  notes: readonly BeamCandidate[],
  beatsPerBar: number,
  restBeats: readonly number[],
): BeamGroup[] {
  if (beatsPerBar % BEAM_SPAN_BEATS !== 0) return groups;
  const plain = (g: BeamGroup) => g.members.every((m) => FIGURE_BEAMS[notes[m].figure] === 1);
  // Counted from the start of the pattern, which is a barline: in a metre the
  // half-bar divides, every barline is a half-bar boundary too.
  const halfBarOf = (m: number) => Math.floor(notes[m].beat / BEAM_SPAN_BEATS + 1e-9);

  const out: BeamGroup[] = [];
  for (const g of groups) {
    const prev = out[out.length - 1];
    const joins =
      prev !== undefined &&
      plain(prev) &&
      plain(g) &&
      // Adjacent in the music, not merely adjacent in the list: a rest or a
      // longer note between them has already ended the beam.
      prev.members[prev.members.length - 1] + 1 === g.members[0] &&
      halfBarOf(g.members[0]) === halfBarOf(prev.members[0]) &&
      // …and nothing rests between them, for the reason above.
      !restBeats.some(
        (r) =>
          r > notes[prev.members[prev.members.length - 1]].beat + 1e-9 &&
          r < notes[g.members[0]].beat - 1e-9,
      );
    if (joins) prev.members = [...prev.members, ...g.members];
    else out.push({ ...g, members: [...g.members] });
  }
  return out;
}

/**
 * How far below the bottom staff line the degree row's centre sits.
 *
 * Handoff 11 §1.2 puts it 35px down (`drop`), and that is where it goes when
 * the music leaves room. Music under the staff does not: A3 puts its notehead
 * *centre* 34px down, a pixel off the row's own centre, so the note and the
 * digit naming it are drawn on top of each other. Then the row moves the
 * least that clears.
 *
 * `ink` is how far below the bottom line the score's writing reaches: its
 * lowest notehead, and what hangs from one — a tie curving under it, the stem
 * of a lower voice, a rest moved down out of another voice's way.
 *
 * Off the whole score, never what is on screen: the row has to hold still
 * while the music scrolls past it, and one that jumped whenever a low note
 * came into view would be worse than one sitting on a notehead.
 *
 * Same trade `sheetPxPerBeat` makes — the design's number unless the material
 * collides with it, then the smallest move that clears.
 */
export function degreeRowDrop(ink: number, drop: number, clear: number, size: number): number {
  return Math.max(drop, ink + clear + size / 2);
}

/** How the degree row is set: the size of its digits, and the gap between one beat's. */
export interface DegreeSetting {
  size: number;
  gap: number;
}

/**
 * The least clear space between one beat's digits and the next beat's, as a
 * share of the type size. A row whose groups stand no further apart than
 * their own digits do is one long number.
 */
const DEGREE_APART = 0.5;

/**
 * How the sheet's degree row is set for one score at one zoom.
 *
 * The design's own figures (`ideal`) wherever every beat's digits stand clear
 * of the next beat's, which is every lesson the design drew. Where they would
 * not — a chord on each quaver, at the zoom's 34 pixels — the row gives the
 * least that clears: first the gap between a chord's digits, down to
 * `least.gap`, and only then the size of the type, down to `least.size`.
 * Past that it is left to collide; nothing readable is smaller.
 *
 * **One setting for the whole row**, off the whole pattern and never what is
 * on screen: digits that tightened where the music was dense and loosened
 * where it was not would read as two kinds of label, and a row whose type
 * changed size as a chord scrolled in would be worse than either. The same
 * trade `sheetPxPerBeat` and `degreeRowDrop` make.
 *
 * `groups` is each struck beat in time order — how many digits it has and how
 * many characters they come to — and `advance` one character's width as a
 * share of the type size (the row is set in a monospace face). The pattern
 * repeats, so its last group also has to clear its first.
 */
export function degreeRowFit(
  groups: readonly { beat: number; count: number; chars: number }[],
  loopBeats: number,
  pxPerBeat: number,
  advance: number,
  ideal: DegreeSetting,
  least: DegreeSetting,
): DegreeSetting {
  // Per neighbouring pair: `size * a + gap * b <= apart` is what clearing means.
  const pairs = groups.map((g, i) => {
    const next = groups[(i + 1) % groups.length];
    const wrap = i + 1 === groups.length ? loopBeats : 0;
    return {
      apart: (next.beat + wrap - g.beat) * pxPerBeat,
      a: (advance * (g.chars + next.chars)) / 2 + DEGREE_APART,
      b: (g.count + next.count - 2) / 2,
    };
  });
  const fits = (s: DegreeSetting) => pairs.every((p) => s.size * p.a + s.gap * p.b <= p.apart + 1e-9);
  if (fits(ideal)) return ideal;

  const gap = Math.min(
    ideal.gap,
    ...pairs.filter((p) => p.b > 0).map((p) => (p.apart - ideal.size * p.a) / p.b),
  );
  if (gap >= least.gap) return { size: ideal.size, gap };

  const size = Math.min(ideal.size, ...pairs.map((p) => (p.apart - least.gap * p.b) / p.a));
  return { size: Math.max(least.size, size), gap: least.gap };
}

// --------------------------------------------------------------- barlines

/**
 * How far before its bar's first beat a barline stands, in pixels from that
 * beat's column to the line's centre.
 *
 * A barline is not *on* the downbeat — the first note of the bar is. The page
 * sets the line a fixed distance before that note (`ideal`) and lets the room
 * before it stretch. This staff cannot stretch: a note is drawn where its
 * beat is, because the playhead is the grading line. So the line takes the
 * page's distance where the music before it leaves room, and otherwise
 * stands **half way between** the two things it separates.
 *
 * `ink` is how far left of the column the bar's first ink reaches (a head's
 * edge, or its accidental), and `room` how far back the ink before the
 * barline ends — both from the column, in pixels. With nothing before it
 * (`Infinity`) the line is at `ideal`. Where the two inks already meet or
 * overlap, half way is the seam between them, which is the least bad place
 * for a line that has to go somewhere.
 */
export function barlineLead(ideal: number, ink: number, room: number): number {
  return Math.min(ideal, (ink + room) / 2);
}

// ------------------------------------------------------------------- zoom

/**
 * The closest two onsets may be drawn, in pixels — **two staff spaces**.
 *
 * Measured off a printed piano transcription rather than chosen. Taking every
 * adjacent pair of note columns across its three pages and normalising by its
 * own staff space (23.7px at 300dpi), the spacings pile up hard in one band:
 * 52% of 471 pairs fall between 2.0 and 2.5 spaces, the median is 2.47, and
 * the tail below 1.5 is chords with a second in them, drawn head-beside-head,
 * rather than successive notes at all.
 *
 * This was **22px, or 1.29 spaces** — about half what the printed page uses,
 * and on a montuno of continuous quaver chords in both hands that is what
 * "this could be much improved" was looking at. A notehead is 1.16 spaces
 * wide, so 1.29 left two pixels of air between one head and the next.
 *
 * Two spaces is the *floor* of the printed band rather than its median, and
 * the difference is paid in lookahead: on that piece, 2.0 spaces shows four
 * bars where 1.29 showed five, and 2.4 would show three and a third. A
 * scrolling trainer has to keep something on screen to read ahead into, so it
 * takes the bottom of what print considers normal and not the middle.
 *
 * Two spaces is for the pace the music moves at. A quicker note only passing
 * through is set closer (`QUICK_NOTE_GAP_PX`).
 */
export const MIN_NOTE_GAP_PX = 34;

/**
 * The closest a **quick note passing through** stands to its neighbour —
 * **1.2 staff spaces**, as close as the same printed transcription ever sets
 * two noteheads: a chord's second, head beside head with the stem between
 * them. A note followed a step away by another, both stems on the side they
 * share, is that same picture, so this is the least room in which two heads
 * and a stem do not run into each other.
 *
 * Two spaces used to go to whatever pair was closest, so one sixteenth
 * passing through a bar of quavers set the zoom for the whole lesson. The
 * practice version of El Día de Mi Suerte has 108 of them, and every step
 * with one in it was drawn twice as wide as the same music without — the
 * user saw it beside their own songs and asked for it as compact as the rest
 * (20 Dec 2026). A printed page does the same with such a note: sets it
 * closer, and leaves the quavers where they were. **One space was tried**,
 * which would have kept those bars exactly as wide as a quaver lesson's:
 * each passing note's stem then ran through the head beside it.
 */
export const QUICK_NOTE_GAP_PX = (1.2 / 2) * MIN_NOTE_GAP_PX;

/**
 * Pixels per beat that keep a lesson's staff legible: the gap its score asks
 * to have two staff spaces (`Score.gap`) gets them.
 *
 * §1.7 leaves this open: "the fix is zooming the view in, not shrinking
 * noteheads — a decision the app has to make, since it changes how much of the
 * run is visible". Rather than pick one number for every lesson, derive it —
 * a lesson of quarters keeps the roll's five bars, and one moving in
 * sixteenths zooms in until they clear. Nothing is ever drawn colliding, and
 * nothing zooms further than it has to.
 */
export function sheetPxPerBeat(gapBeats: number, rollPxPerBeat: number): number {
  if (!Number.isFinite(gapBeats) || gapBeats <= 0) return rollPxPerBeat;
  const needed = MIN_NOTE_GAP_PX / gapBeats;
  return Math.max(rollPxPerBeat, needed);
}

/** The closest two onsets in a set of beats. */
export function smallestGap(beats: readonly number[]): number {
  const sorted = [...new Set(beats)].sort((a, b) => a - b);
  let min = Infinity;
  for (let i = 1; i < sorted.length; i++) min = Math.min(min, sorted[i] - sorted[i - 1]);
  return Number.isFinite(min) ? min : 0;
}
