import { describe, expect, it } from "vitest";
import {
  FIGURE_BEAMS,
  FIGURE_BEATS,
  ACCIDENTAL_EM_CENTRE,
  MIDDLE_LINE_STEP,
  STEM_EM_LEN,
  FLAG_EM_TIP,
  FLAG,
  stemTip,
  stemsUp,
  BRACE_INK_EM,
  CLEF_INK_EM,
  CLEF_REF_EM,
  beamGroups,
  type BeamCandidate,
  NOTEHEAD_EM_HALF_WIDTH,
  WHOLE_NOTE_EM,
  MIN_NOTE_GAP_PX,
  QUICK_NOTE_GAP_PX,
  NOTEHEAD_EM_CENTRE,
  NOTEHEAD_EM_HEIGHT,
  degreeAt,
  degreeLabel,
  degreeOf,
  nameOf,
  noteNameIn,
  whiteKeyDegree,
  fifthsOf,
  degreeRowDrop,
  degreeRowFit,
  barlineLead,
  CLEF_STEP_OFFSET,
  bassSignatureMarks,
  keyName,
  keySignatureFor,
  tonicLetter,
  signatureAlters,
  signatureMarks,
  spell,
  spellAs,
  writingsOf,
  barAccidentals,
  beatsOf,
  silenceRests,
  REST_SEAT,
  REST_GLYPH,
  figureFor,
  ledgerSteps,
  sheetPxPerBeat,
  smallestGap,
  staffStep,
  tieSpan,
} from "@/engine/notation";
import { noteName } from "@/engine/pitch";

/**
 * These two came off the font binary — the glyph bounds of U+1D15D at
 * unitsPerEm 1000 — not out of the handoff, which asks to be checked rather
 * than copied. Replace the font and both have to be measured again.
 */
describe("the font's measured constants", () => {
  it("makes a notehead exactly one staff space tall", () => {
    expect(NOTEHEAD_EM_HEIGHT).toBeCloseTo(0.252, 3);
    // The scale factor the renderer sizes the glyph by.
    expect(17 / NOTEHEAD_EM_HEIGHT).toBeCloseTo(67.46, 1);
  });

  it("seats the notehead centre just above the baseline", () => {
    expect(NOTEHEAD_EM_CENTRE).toBeCloseTo(0.134, 3);
  });

  it("puts a bare head and a stem at the same width the glyph does", () => {
    // A chord's heads are drawn, a single note's comes from the font, and the
    // two sit side by side on one staff — so the drawn one has to be the same
    // size. Rasterised at the drawn size, a stemmed head spans 0.0519..0.3446em
    // about a centre of 0.1983, and the stem sits on that right edge.
    expect(NOTEHEAD_EM_HALF_WIDTH).toBeCloseTo(0.1464, 4);
    expect(NOTEHEAD_EM_HALF_WIDTH * 2).toBeCloseTo(0.3446 - 0.0519, 3);
  });

  it("seats the whole note, the one figure still a glyph, by its own ink", () => {
    // Rasterised at 400px: the whole note's ink runs 0.05..0.465em from the
    // pen. Its centre is what the glyph is drawn back by, so the head lands
    // on its beat like every drawn one — the figure handoff 11 §1.2 names —
    // and its half-width is what a neighbour has to clear.
    expect(WHOLE_NOTE_EM.dx).toBeCloseTo((0.05 + 0.465) / 2, 2);
    expect(WHOLE_NOTE_EM.halfWidth).toBeCloseTo((0.465 - 0.05) / 2, 2);
    // A good deal wider than a stemmed head, which is why it keeps its glyph.
    expect(WHOLE_NOTE_EM.halfWidth).toBeGreaterThan(NOTEHEAD_EM_HALF_WIDTH * 1.3);
  });

  it("lines the sharp and the natural up with a notehead, and not the flat", () => {
    // Measured from each glyph's counter — the hole it encloses, which is the
    // part that sits on the line. Noto draws the sharp and the natural to
    // land level with a notehead, and it says so to three decimal places.
    expect(ACCIDENTAL_EM_CENTRE.sharp).toBeCloseTo(NOTEHEAD_EM_CENTRE, 3);
    expect(ACCIDENTAL_EM_CENTRE.natural).toBeCloseTo(NOTEHEAD_EM_CENTRE, 3);
    // The flat is the exception: its bowl hangs below a stem that rises out
    // of the way, so centring it like the others lifts it off its own line.
    expect(ACCIDENTAL_EM_CENTRE.flat).toBeCloseTo(0.1175, 4);
    expect(ACCIDENTAL_EM_CENTRE.flat).toBeLessThan(NOTEHEAD_EM_CENTRE);
  });

  it("seats the bass clef on the midpoint of its two dots", () => {
    // The F clef decomposes into three contours: the hook, and two dots at
    // 0.700..0.809 and 0.480..0.589em. Their centres straddle the F line and
    // the line is the midpoint — the font saying where the clef points.
    expect(CLEF_REF_EM.bass).toBeCloseTo((0.7545 + 0.5345) / 2, 4);
    // The treble's reference is the notehead centre, like every other glyph.
    expect(CLEF_REF_EM.treble).toBe(NOTEHEAD_EM_CENTRE);
    // And the two are nowhere near each other, which is why one number for
    // both would have put the bass clef half a staff out.
    expect(CLEF_REF_EM.bass - CLEF_REF_EM.treble).toBeGreaterThan(0.5);
  });

  it("gives the bass clef more width than the treble, which the gutter pays for", () => {
    expect(CLEF_INK_EM.treble).toBeCloseTo(0.661, 4);
    expect(CLEF_INK_EM.bass).toBeCloseTo(0.742, 4);
    expect(CLEF_INK_EM.bass).toBeGreaterThan(CLEF_INK_EM.treble);
    // At the drawn staff size that difference is real pixels, not rounding —
    // enough to put the first accidental of a signature on the clef.
    expect((CLEF_INK_EM.bass - CLEF_INK_EM.treble) * (17 / NOTEHEAD_EM_HEIGHT)).toBeGreaterThan(5);
  });

  it("makes the brace fill its em box, and start right of its own pen", () => {
    // Top to bottom exactly, which is what lets the renderer size it by the
    // system's height and drop it on both outer staff lines with no fudge.
    expect(BRACE_INK_EM.top - BRACE_INK_EM.bottom).toBe(1);
    // And the left bearing, which is the one that was dropped: the ink is
    // 0.161em wide but its right edge is 0.211em from the pen.
    expect(BRACE_INK_EM.x1 - BRACE_INK_EM.x0).toBeCloseTo(0.161, 4);
    expect(BRACE_INK_EM.x0).toBeGreaterThan(0);
  });

  it("takes the stem's length off the font, not a round number", () => {
    // The composed quarter's ink stops at 1.009em and the notehead centre is
    // at 0.134em, so the font's own stem is the difference — 3.47 staff
    // spaces, which is the 3.5 engraving asks for. The drawn stems used a
    // flat 32px, under two spaces, so a chord's stem was little over half the
    // one on the single note beside it.
    expect(STEM_EM_LEN).toBeCloseTo(0.875, 3);
    expect(STEM_EM_LEN * (17 / NOTEHEAD_EM_HEIGHT)).toBeCloseTo(59, 0);
    expect(STEM_EM_LEN * (17 / NOTEHEAD_EM_HEIGHT) / 17).toBeGreaterThan(3.4);
    // The flag meets the stem at the same tip the stem is measured to.
    expect(FLAG_EM_TIP).toBeCloseTo(STEM_EM_LEN + NOTEHEAD_EM_CENTRE, 6);
  });

  it("has a combining flag for every figure that carries one", () => {
    // Indexed by beam count, so FIGURE_BEAMS reads straight into it.
    for (const figure of ["eighth", "sixteenth", "thirtysecond"] as const) {
      expect(FLAG[FIGURE_BEAMS[figure]]).toBeTruthy();
    }
    expect(FLAG[FIGURE_BEAMS.quarter]).toBe("");
  });
});

describe("stemsUp", () => {
  // Steps are positions on the note's own staff: 0 is the bottom line, 8 the
  // top, and MIDDLE_LINE_STEP the line the rule turns on.
  it("puts the middle line on the third line", () => {
    expect(MIDDLE_LINE_STEP).toBe(4);
  });

  it("sends a low note's stem up and a high note's down", () => {
    expect(stemsUp([0])).toBe(true); // bottom line
    expect(stemsUp([3])).toBe(true); // just under the middle
    expect(stemsUp([8])).toBe(false); // top line
    expect(stemsUp([5])).toBe(false); // just over the middle
  });

  it("sends a note on the middle line down, which is the convention", () => {
    expect(stemsUp([MIDDLE_LINE_STEP])).toBe(false);
  });

  it("lets the note furthest from the middle decide a chord", () => {
    // Bottom note is four steps out, top note only one: the chord goes up.
    expect(stemsUp([0, 3, 5])).toBe(true);
    // And the reverse — the top note is furthest, so the chord goes down.
    expect(stemsUp([3, 5, 8])).toBe(false);
  });

  it("sends an evenly straddling chord down", () => {
    // Equally far either way is the genuinely ambiguous case, and notation
    // settles it downward rather than leaving it to the order of the notes.
    expect(stemsUp([2, 6])).toBe(false);
    expect(stemsUp([6, 2])).toBe(false);
    expect(stemsUp([0, 8])).toBe(false);
  });

  it("answers for an empty set without throwing", () => {
    // Never reached — a column is built from at least one note — but a
    // Math.min over nothing is -Infinity and would place a stem off-screen.
    expect(stemsUp([])).toBe(true);
  });

  it("holds below the staff and above it", () => {
    expect(stemsUp([-6])).toBe(true); // well below, on ledgers
    expect(stemsUp([14])).toBe(false); // well above
  });
});

describe("stemTip", () => {
  /** How far a stem ends past the nearest of its heads, in staff spaces — half a step each. */
  const past = (steps: number[], up: boolean, o?: Parameters<typeof stemTip>[2]): number => {
    const tip = stemTip(steps, up, o);
    return up ? (tip - Math.max(...steps)) / 2 : (Math.min(...steps) - tip) / 2;
  };

  it("is as long as the printed page draws it, past the last head it goes by", () => {
    // Read off the Lavoe transcription at 600dpi, its staff space 47.3px.
    // The Intro's chords, on their own staves: a third in the right hand, a
    // sixth in the left, all of them 3.47 to 3.49 past the lowest note.
    expect(past([5, 7], false)).toBeCloseTo(3.47, 1);
    expect(past([7, 10, 12], false)).toBeCloseTo(3.47, 1);
    // Part C's F and A flat, stem up: 3.53 past the A flat.
    expect(past([1, 3], true)).toBeCloseTo(3.47, 1);
    // A single note is a chord of one, and its stem the font's own.
    expect(past([6], false)).toBeCloseTo(3.47, 1);
    expect(past([1], true)).toBeCloseTo(3.47, 1);
  });

  it("is shorter pointing away from the staff, as the page's are", () => {
    // Part C's A flat and C, stem down: 3.25 past the A flat, a step under
    // the middle line. The Coro's octaves, whose low G is two under: 2.98.
    expect(past([3, 5], false)).toBeCloseTo(3.25, 1);
    expect(past([2, 5, 7, 9], false)).toBeCloseTo(2.98, 1);
    // The same the other way up, and never under two and a half.
    expect(past([5], true)).toBeCloseTo(past([3], false), 6);
    expect(past([-6], false)).toBe(2.5);
    expect(past([14], true)).toBe(2.5);
  });

  it("leaves a flag room to hang", () => {
    // A down-stem's flag curls back up beside its own heads, so it takes the
    // full stem wherever the chord sits: this is the Mambo's left hand, whose
    // flags were drawn through its lowest note.
    expect(past([7, 10, 12], false, { flags: 1 })).toBeCloseTo(3.47, 1);
    expect(past([-2], false, { flags: 1 })).toBeCloseTo(3.47, 1);
    // Two flags reach a quarter of a space further up than one.
    expect(past([7], false, { flags: 2 })).toBeCloseTo(3.47 + 0.25, 1);
    // An up-stem's hangs clear of them, and needs only its own height.
    expect(past([7, 10, 12], true, { flags: 1 })).toBeCloseTo(3.01, 2);
    expect(past([12], true, { flags: 2 })).toBeCloseTo(3.26, 2);
    // Inside the staff nothing is short, flagged or not.
    expect(past([1], true, { flags: 1 })).toBeCloseTo(3.47, 1);
  });

  it("keeps a stack of beams off the nearest head", () => {
    // Three beams are 2.16 spaces deep. On a stem already short for pointing
    // away from the staff they would leave a third of a space of it.
    const stack = 0.553 + 2 * 0.803;
    expect(past([-6], false, { stack })).toBeCloseTo(1 + stack, 6);
    // One beam leaves plenty, so it changes nothing.
    expect(past([2, 9], false, { stack: 0.553 })).toBeCloseTo(past([2, 9], false), 6);
  });

  it("reaches the middle line from far outside the staff", () => {
    // Four ledger lines up and four down: a full stem would end short of the
    // staff's own middle, and belong to nothing.
    expect(stemTip([16], false)).toBe(MIDDLE_LINE_STEP);
    expect(stemTip([-8], true)).toBe(MIDDLE_LINE_STEP);
    // One note is enough to need it, but it is the nearest that decides.
    expect(stemTip([16, 9], false)).toBeCloseTo(9 - 2 * 3.47, 1);
  });
});

describe("figureFor", () => {
  it("names the plain values", () => {
    expect(figureFor(4)).toEqual({ figure: "whole", dotted: false });
    expect(figureFor(2)).toEqual({ figure: "half", dotted: false });
    expect(figureFor(1)).toEqual({ figure: "quarter", dotted: false });
    expect(figureFor(0.5)).toEqual({ figure: "eighth", dotted: false });
    expect(figureFor(0.25)).toEqual({ figure: "sixteenth", dotted: false });
  });

  it("names the dotted ones", () => {
    expect(figureFor(3)).toEqual({ figure: "half", dotted: true });
    expect(figureFor(1.5)).toEqual({ figure: "quarter", dotted: true });
    expect(figureFor(0.75)).toEqual({ figure: "eighth", dotted: true });
  });

  it("draws a zero-length note as a quarter rather than dropping it", () => {
    // Every pad lesson: a drum has decayed before you could let go.
    expect(figureFor(0)).toEqual({ figure: "quarter", dotted: false });
    expect(figureFor(-1)).toEqual({ figure: "quarter", dotted: false });
  });

  it("picks the nearest drawable value for a length notation cannot spell", () => {
    // Nothing is exactly 1.2 beats; a quarter is nearer than a dotted quarter.
    expect(figureFor(1.2).figure).toBe("quarter");
    expect(figureFor(1.4)).toEqual({ figure: "quarter", dotted: true });
  });

  it("round-trips every value it can name", () => {
    for (const [figure, beats] of Object.entries(FIGURE_BEATS)) {
      expect(figureFor(beats)).toEqual({ figure, dotted: false });
      expect(figureFor(beats * 1.5)).toEqual({ figure, dotted: true });
    }
  });

  it("agrees with beatsOf", () => {
    for (const b of [4, 3, 2, 1.5, 1, 0.75, 0.5, 0.25]) {
      expect(beatsOf(figureFor(b))).toBeCloseTo(b, 9);
    }
  });
});

describe("staffStep", () => {
  it("puts E4 on the bottom line", () => {
    expect(staffStep(64)).toBe(0); // E4, the treble staff's bottom line
  });

  it("walks diatonically, not chromatically", () => {
    expect(staffStep(65)).toBe(1); // F4, the space above
    expect(staffStep(66)).toBe(1); // F#4 shares F's position
    expect(staffStep(67)).toBe(2); // G4, second line
  });

  it("places the landmarks the handoff names", () => {
    expect(staffStep(67)).toBe(2); // G4 on the second line
    expect(staffStep(72)).toBe(5); // C5 in the third space
    expect(staffStep(60)).toBe(-2); // C4 one ledger below
  });

  it("puts F5 on the top line", () => {
    expect(staffStep(77)).toBe(8);
  });

  it("keeps an octave exactly seven steps", () => {
    expect(staffStep(76) - staffStep(64)).toBe(7);
  });
});

describe("ledgerSteps", () => {
  it("asks for none inside the staff", () => {
    for (const step of [0, 2, 4, 6, 8, 1, 7]) expect(ledgerSteps(step)).toEqual([]);
  });

  it("gives C4 a single line below", () => {
    expect(ledgerSteps(-2)).toEqual([-2]);
  });

  it("gives the note in the space below that same one line", () => {
    // B3 hangs under the ledger it shares with C4.
    expect(ledgerSteps(-3)).toEqual([-2]);
  });

  it("stacks them going further out", () => {
    expect(ledgerSteps(-4)).toEqual([-2, -4]);
    expect(ledgerSteps(10)).toEqual([10]);
    expect(ledgerSteps(13)).toEqual([10, 12]);
  });
});

describe("the sheet zoom", () => {
  it("gives the closest pair two staff spaces, which is what print does", () => {
    // Measured across a printed piano transcription: 52% of adjacent note
    // columns sit between 2.0 and 2.5 staff spaces apart, median 2.47. This
    // was 1.29 spaces — half the page's — which left two pixels of air
    // between one notehead and the next on a passage of continuous quavers.
    expect(MIN_NOTE_GAP_PX).toBe(2 * 17);
    // A notehead is 1.16 spaces wide, so two spaces is a little over one
    // head of clear air between neighbours.
    const head = 2 * NOTEHEAD_EM_HALF_WIDTH * (17 / NOTEHEAD_EM_HEIGHT);
    expect(MIN_NOTE_GAP_PX - head).toBeGreaterThan(head * 0.6);
  });

  it("sets a quick note passing through as close as print sets two heads", () => {
    // A chord's second, head beside head with the stem between: 1.2 spaces,
    // off the same printed page. Clear of a head, and well inside two spaces.
    expect(QUICK_NOTE_GAP_PX).toBeCloseTo(1.2 * 17, 9);
    const head = 2 * NOTEHEAD_EM_HALF_WIDTH * (17 / NOTEHEAD_EM_HEIGHT);
    expect(QUICK_NOTE_GAP_PX).toBeGreaterThan(head);
    expect(QUICK_NOTE_GAP_PX).toBeLessThan(MIN_NOTE_GAP_PX);
  });

  it("leaves a lesson of quarters at the roll's zoom", () => {
    expect(sheetPxPerBeat(1, 64)).toBe(64);
  });

  it("zooms in until sixteenths clear the notehead", () => {
    // 64px per beat puts sixteenths 16px apart, which collides at 22px wide.
    const px = sheetPxPerBeat(0.25, 64);
    expect(px).toBe(MIN_NOTE_GAP_PX / 0.25);
    expect(px * 0.25).toBeGreaterThanOrEqual(MIN_NOTE_GAP_PX);
  });

  it("never zooms out below the roll, however sparse the lesson", () => {
    expect(sheetPxPerBeat(4, 64)).toBe(64);
  });

  it("has an answer for a lesson with one note", () => {
    expect(sheetPxPerBeat(0, 64)).toBe(64);
  });

  it("clears every built-in note spacing it is given", () => {
    for (const gap of [1, 0.5, 0.25]) {
      expect(sheetPxPerBeat(gap, 64) * gap).toBeGreaterThanOrEqual(MIN_NOTE_GAP_PX);
    }
  });
});

describe("smallestGap", () => {
  it("finds the closest pair", () => {
    expect(smallestGap([0, 1, 1.25, 3])).toBeCloseTo(0.25, 9);
  });

  it("ignores notes struck together, which do not crowd each other", () => {
    // A chord is one column, not two neighbours.
    expect(smallestGap([0, 0, 0, 2])).toBe(2);
  });

  it("has an answer for one note, or none", () => {
    expect(smallestGap([1])).toBe(0);
    expect(smallestGap([])).toBe(0);
  });
});

// ------------------------------------------------------------ key signature

/** Pitch classes of a scale, from a tonic and the major pattern. */
const major = (tonic: number) => [0, 2, 4, 5, 7, 9, 11].map((s) => 60 + tonic + s);

describe("signatureMarks", () => {
  it("draws nothing at all for C", () => {
    expect(signatureMarks(0)).toEqual([]);
  });

  it("puts E major's four sharps where an engraver puts them", () => {
    // F♯ top line, C♯ third space, G♯ above the staff, D♯ fourth line — the
    // shape a reader recognises before reading any of them.
    expect(signatureMarks(4)).toEqual([
      { step: 8, accidental: "sharp" },
      { step: 5, accidental: "sharp" },
      { step: 9, accidental: "sharp" },
      { step: 6, accidental: "sharp" },
    ]);
  });

  it("puts B♭ major's two flats on B and E", () => {
    expect(signatureMarks(-2)).toEqual([
      { step: 4, accidental: "flat" },
      { step: 7, accidental: "flat" },
    ]);
  });

  it("keeps every accidental within reach of the staff", () => {
    // Ledger lines in a signature would be an engraving error; the positions
    // are chosen so all seven sit on or just above the five lines.
    for (let f = -7; f <= 7; f++) {
      for (const m of signatureMarks(f)) {
        expect(m.step).toBeGreaterThanOrEqual(0);
        expect(m.step).toBeLessThanOrEqual(9);
      }
    }
  });

  it("grows one accidental at a time, keeping the ones before it", () => {
    for (let f = 1; f <= 7; f++) {
      expect(signatureMarks(f)).toHaveLength(f);
      expect(signatureMarks(f).slice(0, f - 1)).toEqual(signatureMarks(f - 1));
      expect(signatureMarks(-f).slice(0, f - 1)).toEqual(signatureMarks(-(f - 1)));
    }
  });
});

describe("silenceRests", () => {
  it("writes a quaver's silence as a quaver rest", () => {
    // The Lavoe intro's: quaver, quaver, this, quaver, then crotchets.
    expect(silenceRests(1, 1.5, 4)).toEqual([{ beat: 1, figure: "eighth" }]);
  });

  it("never crosses a barline", () => {
    // A silence running from the last quaver of one bar into the next is two
    // rests, not one dotted crotchet lying across the line.
    expect(silenceRests(3.5, 5, 4)).toEqual([
      { beat: 3.5, figure: "eighth" },
      { beat: 4, figure: "quarter" },
    ]);
  });

  it("never starts a value off its own multiple", () => {
    // 0.5 to 2 is a beat and a half. Printed as a quaver then a crotchet —
    // never one dotted crotchet starting on an offbeat.
    expect(silenceRests(0.5, 2, 4)).toEqual([
      { beat: 0.5, figure: "eighth" },
      { beat: 1, figure: "quarter" },
    ]);
  });

  it("takes the longest rest that fits where it stands", () => {
    expect(silenceRests(0, 1, 4)).toEqual([{ beat: 0, figure: "quarter" }]);
    expect(silenceRests(2, 4, 4)).toEqual([{ beat: 2, figure: "half" }]);
    // A minim rest may not start on beat two: a crotchet, then the minim.
    expect(silenceRests(1, 4, 4)).toEqual([
      { beat: 1, figure: "quarter" },
      { beat: 2, figure: "half" },
    ]);
  });

  it("writes a silent bar as one rest, in any metre", () => {
    // 4/4 reaches this by the greedy fill alone; 3/4 would otherwise get a
    // minim and a crotchet, which is not how a silent bar is written.
    expect(silenceRests(4, 8, 4)).toEqual([{ beat: 4, figure: "whole" }]);
    expect(silenceRests(3, 6, 3)).toEqual([{ beat: 3, figure: "whole" }]);
    // Two silent bars are two of them.
    expect(silenceRests(0, 8, 4)).toEqual([
      { beat: 0, figure: "whole" },
      { beat: 4, figure: "whole" },
    ]);
  });

  it("has nothing to write for no silence", () => {
    expect(silenceRests(2, 2, 4)).toEqual([]);
  });

  it("says nothing rather than lying about a tuplet", () => {
    // A silence starting a third of the way into a beat is on no grid an
    // undotted rest can stand on; drawing the nearest one would misstate the
    // rhythm.
    expect(silenceRests(1 / 3, 1, 4)).toEqual([]);
  });
});

describe("rest seating", () => {
  it("hangs the semibreve and sits the minim in the same space", () => {
    // The pair is told apart by hanging against sitting, not by shape — they
    // are the same glyph box. The whole's top goes on the fourth line and the
    // half's bottom on the middle one, which puts both in the space between.
    expect(REST_SEAT.whole.step).toBe(6);
    expect(REST_SEAT.half.step).toBe(4);
    // And the font draws them adjacent: the whole's bottom is the half's top.
    expect(REST_SEAT.whole.em - 0.134).toBeCloseTo(REST_SEAT.half.em + 0.134, 3);
  });

  it("centres every shorter rest on the middle line", () => {
    for (const f of ["quarter", "eighth", "sixteenth", "thirtysecond"] as const) {
      expect(REST_SEAT[f].step).toBe(4);
    }
    // The font says so itself — three of them agree to a thousandth.
    expect(REST_SEAT.quarter.em).toBeCloseTo(0.5, 2);
    expect(REST_SEAT.eighth.em).toBeCloseTo(0.5, 2);
    expect(REST_SEAT.sixteenth.em).toBeCloseTo(0.5, 2);
  });

  it("has a glyph and a seat for every figure", () => {
    for (const f of Object.keys(REST_GLYPH) as Array<keyof typeof REST_GLYPH>) {
      expect(REST_GLYPH[f]).toBeTruthy();
      expect(REST_SEAT[f].dx).toBeGreaterThan(0);
    }
  });
});

describe("keySignatureFor", () => {
  it("finds E major from the notes of E major", () => {
    // The case this was built for: an imported clip in four sharps.
    expect(keySignatureFor(major(4))).toBe(4);
  });

  it("finds the signature of every major key from its own scale", () => {
    // Five each way. Beyond that the signatures start meeting their own
    // enharmonic twins, which is the next test.
    for (let fifths = -5; fifths <= 5; fifths++) {
      // Tonic of the major key with this signature, as a pitch class.
      const tonic = ((fifths * 7) % 12 + 12) % 12;
      expect(keySignatureFor(major(tonic))).toBe(fifths);
    }
  });

  it("takes the simpler of two signatures that sound the same", () => {
    // C♯ major and D♭ major are the same seven keys on the controller. Seven
    // sharps or five flats, and nobody writes the seven.
    expect(keySignatureFor(major(1))).toBe(-5);
    // At six each way there is nothing to choose on count, and the tie is
    // settled toward sharps rather than by whichever was tested first.
    expect(keySignatureFor(major(6))).toBe(6);
  });

  it("reads the relative minor as the same signature, there being one", () => {
    // A natural minor is C major's seven pitch classes from a different
    // tonic, and a signature cannot tell the two apart — nor need it.
    const aMinor = [0, 2, 3, 5, 7, 8, 10].map((s) => 69 + s);
    expect(keySignatureFor(aMinor)).toBe(0);
    // Likewise C♯ minor, which is the minor of the case this was built for.
    const cSharpMinor = [0, 2, 3, 5, 7, 8, 10].map((s) => 61 + s);
    expect(keySignatureFor(cSharpMinor)).toBe(4);
  });

  it("stays in C for a fragment that fits several keys equally", () => {
    // A bare C major triad is diatonic to C, F and G alike. The tie goes to
    // the plainest, not to whichever was tried first.
    expect(keySignatureFor([60, 64, 67])).toBe(0);
  });

  it("is not swayed by one passing accidental", () => {
    // Notes are counted, not pitch classes, so a single chromatic cannot
    // outvote a tonic that sounds twenty times.
    const cMajor = Array.from({ length: 20 }, (_, i) => major(0)[i % 7]);
    expect(keySignatureFor([...cMajor, 61])).toBe(0);
  });

  it("has an answer for a lesson with no notes", () => {
    expect(keySignatureFor([])).toBe(0);
  });

  it("gives a minor key its own signature when the seventh is raised", () => {
    // A montuno vamping Cm, B♭ and G7, as the printed Lavoe transcription
    // does: C D E♭ F G B♭ and the B♮ of the dominant, and never an A of either
    // kind. Counting every outside note alike, B♭ major's two flats tie with
    // C minor's three and the simpler wins — a flat short of the print.
    const vamp = [60, 63, 67, 62, 65, 70, 67, 71, 74, 60, 63, 67];
    expect(keySignatureFor(vamp)).toBe(-3);
    // A harmonic minor outright: the G♯ does not argue for three sharps.
    expect(keySignatureFor([69, 71, 72, 74, 76, 77, 80, 81])).toBe(0);
  });

  it("still charges the leading note, so a bare dominant is not a minor key", () => {
    // An E major triad is the dominant of A minor. Free, it would be written
    // with no signature and a sharp on every G; at half price the three
    // sharps that hold it outright still win.
    expect(keySignatureFor([64, 68, 71])).toBe(3);
    // And one G♯ in a page of C major is still C major.
    const cMajor = Array.from({ length: 20 }, (_, i) => major(0)[i % 7]);
    expect(keySignatureFor([...cMajor, 68])).toBe(0);
  });

  it("never picks a key that costs more accidentals than another", () => {
    const notes = major(4);
    const cost = (fifths: number) =>
      notes.filter((p) => spell(p, fifths).accidental !== null).length;
    const chosen = keySignatureFor(notes);
    for (let f = -7; f <= 7; f++) expect(cost(chosen)).toBeLessThanOrEqual(cost(f));
  });
});

describe("spell", () => {
  it("leaves a white key in C where the key-less reading has it", () => {
    for (let p = 36; p <= 96; p++) {
      if ([1, 3, 6, 8, 10].includes(p % 12)) continue;
      expect(spell(p, 0)).toEqual({ step: staffStep(p), accidental: null, alter: 0 });
    }
  });

  it("names C major's black keys the way C major uses them", () => {
    // C♯ D♯ F♯ G♯ A♯ is how a keyboard is labelled, not how music is written:
    // the E♭ of a C minor chord and the B♭ of a C7 are flats in any score.
    expect(spell(61, 0)).toEqual({ step: -2, accidental: "sharp", alter: 1 }); // C♯4
    expect(spell(63, 0)).toEqual({ step: 0, accidental: "flat", alter: -1 }); // E♭4
    expect(spell(66, 0)).toEqual({ step: 1, accidental: "sharp", alter: 1 }); // F♯4
    expect(spell(68, 0)).toEqual({ step: 2, accidental: "sharp", alter: 1 }); // G♯4
    expect(spell(70, 0)).toEqual({ step: 4, accidental: "flat", alter: -1 }); // B♭4
  });

  it("has the same habit in every key: ♯1 ♭3 ♯4 ♯5 ♭7", () => {
    for (let fifths = -4; fifths <= 4; fifths++) {
      const tonic = 60 + (((fifths * 7) % 12) + 12) % 12;
      expect(degreeOf(tonic + 1, fifths)).toEqual({ degree: 1, alter: 1 });
      expect(degreeOf(tonic + 3, fifths)).toEqual({ degree: 3, alter: -1 });
      expect(degreeOf(tonic + 6, fifths)).toEqual({ degree: 4, alter: 1 });
      expect(degreeOf(tonic + 8, fifths)).toEqual({ degree: 5, alter: 1 });
      expect(degreeOf(tonic + 10, fifths)).toEqual({ degree: 7, alter: -1 });
    }
  });

  it("takes the other name sooner than write a double sharp or flat", () => {
    // F♯ major raises its tonic to F𝄪, which nobody wants to read: G♮.
    expect(spell(67, 6)).toEqual({ step: 2, accidental: "natural", alter: 0 });
    // G♭ major's lowered third would be B𝄫: A♮.
    expect(spell(69, -6)).toEqual({ step: 3, accidental: "natural", alter: 0 });
    for (let fifths = -7; fifths <= 7; fifths++) {
      for (let p = 36; p <= 96; p++) expect(Math.abs(spell(p, fifths).alter)).toBeLessThanOrEqual(1);
    }
  });

  it("draws E major's own notes bare — the whole point of a signature", () => {
    for (const p of major(4)) expect(spell(p, 4).accidental).toBeNull();
  });

  it("keeps a sharpened note on its unaltered letter", () => {
    // F♯5 in E major sits on the top line, where F sits, and takes nothing.
    expect(spell(78, 4)).toEqual({ step: 8, accidental: null, alter: 1 });
    // In C it is the same line, but now it has to say so.
    expect(spell(78, 0)).toEqual({ step: 8, accidental: "sharp", alter: 1 });
  });

  it("asks for a natural where the signature would sharpen", () => {
    // G♮5 in E major: the signature says G♯, so the G has to be cancelled.
    expect(spell(79, 4)).toEqual({ step: 9, accidental: "natural", alter: 0 });
  });

  it("spells a flat key with flats, not their sharp equivalents", () => {
    // B♭4 in F major is a B on the third line, covered by the signature —
    // not the A♯ the key-less spelling gave it.
    expect(spell(70, -1)).toEqual({ step: 4, accidental: null, alter: -1 });
  });

  it("lands every pitch on a line or space the signature agrees with", () => {
    // Round trip: whatever it spells, reading the staff position and the
    // accidental back has to give the pitch that went in.
    const semitone = { sharp: 1, flat: -1, natural: 0, null: 0 } as const;
    for (let fifths = -7; fifths <= 7; fifths++) {
      const alters = signatureAlters(fifths);
      for (let pitch = 36; pitch <= 96; pitch++) {
        const { step, accidental } = spell(pitch, fifths);
        // Step back to a letter and octave, then to a sounding pitch.
        const diatonic = step + 30; // bottom line E4 is diatonic 30
        const letter = ((diatonic % 7) + 7) % 7;
        const octave = Math.floor(diatonic / 7);
        const natural = (octave + 1) * 12 + [0, 2, 4, 5, 7, 9, 11][letter];
        const alter = accidental === null ? alters[letter] : semitone[accidental];
        expect(natural + alter).toBe(pitch);
      }
    }
  });

  it("never draws an accidental a note does not need", () => {
    // In its own key every scale degree is bare; the count of accidentals in
    // a scale is exactly zero, whatever the key.
    for (let fifths = -7; fifths <= 7; fifths++) {
      const tonic = ((fifths * 7) % 12 + 12) % 12;
      for (const p of major(tonic)) expect(spell(p, fifths).accidental).toBeNull();
    }
  });

  it("says how the written letter is altered", () => {
    // B♮4 in C minor: the letter B, plain — which the signature would flatten.
    expect(spell(71, -3)).toMatchObject({ step: 4, accidental: "natural", alter: 0 });
    // E♭4, covered by the signature, is still a flattened E.
    expect(spell(63, -3)).toMatchObject({ step: 0, accidental: null, alter: -1 });
  });
});

describe("writingsOf and spellAs", () => {
  it("gives a note of the key its one name", () => {
    expect(writingsOf(64, 0)).toEqual({ inKey: { letter: 2, alter: 0 }, raised: null, lowered: null });
    // E♭ in three flats is in the key, as E lowered.
    expect(writingsOf(63, -3).inKey).toEqual({ letter: 2, alter: -1 });
  });

  it("gives a note outside it two: the scale note below raised, the one above lowered", () => {
    // G♯ / A♭ in C.
    expect(writingsOf(68, 0)).toEqual({
      inKey: null,
      raised: { letter: 4, alter: 1 },
      lowered: { letter: 5, alter: -1 },
    });
    // In three flats B♮ is the key's B♭ raised, or its C lowered.
    expect(writingsOf(71, -3)).toEqual({
      inKey: null,
      raised: { letter: 6, alter: 0 },
      lowered: { letter: 0, alter: -1 },
    });
  });

  it("offers no name that needs a double accidental, and always offers one", () => {
    for (let fifths = -7; fifths <= 7; fifths++) {
      for (let p = 60; p < 72; p++) {
        const w = writingsOf(p, fifths);
        const names = [w.inKey, w.raised, w.lowered].filter((n) => n !== null);
        expect(names.length).toBeGreaterThan(0);
        for (const n of names) expect(Math.abs(n.alter)).toBeLessThanOrEqual(1);
        if (w.inKey) expect(names).toHaveLength(1);
      }
    }
  });

  it("puts the two names of one key twelve fifths apart", () => {
    for (let fifths = -5; fifths <= 5; fifths++) {
      for (let p = 60; p < 72; p++) {
        const w = writingsOf(p, fifths);
        if (w.raised && w.lowered) expect(fifthsOf(w.raised) - fifthsOf(w.lowered)).toBe(12);
      }
    }
    // The line itself: F C G D A E B, then the sharps, a fifth at a time.
    expect([3, 0, 4, 1, 5, 2, 6].map((letter) => fifthsOf({ letter, alter: 0 }))).toEqual([-1, 0, 1, 2, 3, 4, 5]);
    expect(fifthsOf({ letter: 3, alter: 1 })).toBe(6); // F♯
    expect(fifthsOf({ letter: 6, alter: -1 })).toBe(-2); // B♭
  });

  it("writes a name on its own line, in the octave the pitch is in", () => {
    // A♭4 is on A's space, G♯4 on G's line: one key, two places.
    expect(spellAs(68, { letter: 5, alter: -1 }, 0)).toEqual({ step: 3, accidental: "flat", alter: -1 });
    expect(spellAs(68, { letter: 4, alter: 1 }, 0)).toEqual({ step: 2, accidental: "sharp", alter: 1 });
    // C♭5 is the key B4 written in C's space, an octave "up" on paper.
    expect(spellAs(71, { letter: 0, alter: -1 }, -3)).toEqual({ step: 5, accidental: "flat", alter: -1 });
    // B♯3 is the key C4 written under it.
    expect(spellAs(60, { letter: 6, alter: 1 }, 3)).toEqual({ step: -3, accidental: "sharp", alter: 1 });
    // And a name the signature already gives takes no accidental.
    expect(spellAs(68, { letter: 5, alter: -1 }, -3).accidental).toBeNull();
  });
});

describe("barAccidentals", () => {
  const CMIN = -3;
  /** Notes as `spell` writes them, one bar and staff unless told otherwise. */
  const at = (pitch: number, bar: string | number = "0:t") => {
    const { step, alter } = spell(pitch, CMIN);
    return { bar, step, alter };
  };

  it("marks the first B♮ of a bar in C minor and lets the rest stand", () => {
    // The Lavoe's Coro, G bars: G B♮ D G G B♮ D G — one natural, as printed.
    const bar = [67, 71, 74, 67, 67, 71, 74, 67].map((p) => at(p));
    expect(barAccidentals(bar, CMIN)).toEqual([null, "natural", null, null, null, null, null, null]);
  });

  it("marks it again in the next bar, where the signature is back in force", () => {
    const two = [at(71, "0:t"), at(71, "0:t"), at(71, "1:t")];
    expect(barAccidentals(two, CMIN)).toEqual(["natural", null, "natural"]);
  });

  it("cancels its own accidental when the bar returns to the key's note", () => {
    // B♮ then B♭ in one bar: the flat has to be written back.
    expect(barAccidentals([at(71), at(70)], CMIN)).toEqual(["natural", "flat"]);
  });

  it("holds an accidental to its own line and its own staff", () => {
    // B♮4 then B♮3 is two staff positions; the same B♮4 on the other staff is
    // another staff. Each is marked.
    expect(barAccidentals([at(71), at(59)], CMIN)).toEqual(["natural", "natural"]);
    expect(barAccidentals([at(71, "0:t"), at(71, "0:b")], CMIN)).toEqual(["natural", "natural"]);
  });

  it("marks every note of a chord that needs it, once", () => {
    // The final G7 bar: [B♮4 D5 F5] four times — the naturals on the first.
    const chord = () => [at(71), at(74), at(77)];
    const bar = [...chord(), ...chord(), ...chord(), ...chord()];
    expect(barAccidentals(bar, CMIN).filter(Boolean)).toEqual(["natural"]);
  });

  it("draws nothing for notes the signature covers", () => {
    const scale = [60, 62, 63, 65, 67, 68, 70].map((p) => at(p));
    expect(barAccidentals(scale, CMIN).every((a) => a === null)).toBe(true);
  });
});

// ------------------------------------------------------------- degree mode

describe("degreeOf", () => {
  it("numbers a major scale 1 through 7 from its own tonic", () => {
    for (let fifths = -5; fifths <= 5; fifths++) {
      const tonic = ((fifths * 7) % 12 + 12) % 12;
      const scale = [0, 2, 4, 5, 7, 9, 11].map((s) => 60 + tonic + s);
      scale.forEach((p, i) => {
        expect(degreeOf(p, fifths)).toEqual({ degree: i + 1, alter: 0 });
      });
    }
  });

  it("gives the same degree at every octave", () => {
    for (const oct of [-24, -12, 0, 12, 24]) {
      expect(degreeOf(64 + oct, 0).degree).toBe(3); // E is 3 in C
    }
  });

  it("raises and lowers against the scale, not against the letter", () => {
    // C major: C♯ is the tonic raised.
    expect(degreeOf(61, 0)).toEqual({ degree: 1, alter: 1 });
    expect(degreeOf(68, 0)).toEqual({ degree: 5, alter: 1 }); // G♯
    // E major: the signature makes G♯ the third degree, so a G natural —
    // which notation writes with a *natural* sign — is a flattened third.
    expect(spell(79, 4).accidental).toBe("natural");
    expect(degreeOf(79, 4)).toEqual({ degree: 3, alter: -1 });
  });

  it("names a note by the line it was written on, where a staff has decided", () => {
    // The key G♯ / A♭ in C: on G's line it is the fifth raised, on A's space
    // the sixth lowered — and the label says whichever the staff says.
    expect(degreeAt(2, 68, 0)).toEqual({ degree: 5, alter: 1 });
    expect(degreeAt(3, 68, 0)).toEqual({ degree: 6, alter: -1 });
    expect(degreeLabel(68, 0, 2)).toBe("5#");
    expect(degreeLabel(68, 0, 3)).toBe("6b");
    // Left to itself the label takes the key's habit.
    expect(degreeLabel(68, 0)).toBe("5#");
    // Any octave of the line reads the same.
    expect(degreeAt(3 - 7, 56, 0)).toEqual({ degree: 6, alter: -1 });
  });

  it("never invents a degree outside 1..7 or an alteration beyond a semitone", () => {
    for (let fifths = -7; fifths <= 7; fifths++) {
      for (let p = 36; p <= 96; p++) {
        const d = degreeOf(p, fifths);
        expect(d.degree).toBeGreaterThanOrEqual(1);
        expect(d.degree).toBeLessThanOrEqual(7);
        expect(Math.abs(d.alter)).toBeLessThanOrEqual(1);
      }
    }
  });

  it("agrees with the staff about which line the note is on", () => {
    // Both labellings read the same letter, so they can never disagree about
    // a note's identity — only about how it is named.
    for (let fifths = -7; fifths <= 7; fifths++) {
      for (let p = 55; p <= 84; p++) {
        const letter = ((spell(p, fifths).step + 30) % 7 + 7) % 7;
        const expected = ((letter - tonicLetter(fifths)) % 7 + 7) % 7 + 1;
        expect(degreeOf(p, fifths).degree).toBe(expected);
      }
    }
  });
});

describe("the keyboard's degree column", () => {
  const whites = (from: number) =>
    Array.from({ length: 12 }, (_, i) => from + i).filter((p) =>
      [0, 2, 4, 5, 7, 9, 11].includes(p % 12),
    );

  it("counts the white keys 1 to 7 from the tonic's letter, in every key but the extremes", () => {
    for (let fifths = -5; fifths <= 5; fifths++) {
      const digits = whites(60).map((p) => whiteKeyDegree(p, fifths));
      // Seven white keys, seven different digits.
      expect([...digits].sort(), `fifths ${fifths}`).toEqual([1, 2, 3, 4, 5, 6, 7]);
      // And they climb by one from wherever the tonic's letter is.
      digits.forEach((d, i) => expect(d, `fifths ${fifths}`).toBe(((digits[0] - 1 + i) % 7) + 1));
    }
  });

  it("gives a white key outside the key its own letter's digit, not a neighbour's", () => {
    // E major. The F key is the F♯ beside it lowered — the 2 — though the
    // note F♮ on its own is spelled E♯, the raised 1.
    expect(degreeOf(65, 4)).toEqual({ degree: 1, alter: 1 });
    expect(whiteKeyDegree(65, 4)).toBe(2);
    // A♭ major: B♮ on its own is C♭, the lowered 3; the B key is the 2.
    expect(degreeOf(71, -4)).toEqual({ degree: 3, alter: -1 });
    expect(whiteKeyDegree(71, -4)).toBe(2);
  });

  it("lets the scale claim a white key under another letter", () => {
    // F♯ major's seventh degree is E♯, and the key that plays it is F.
    expect(whiteKeyDegree(65, 6)).toBe(7);
    // G♭ major's fourth is C♭, played on B.
    expect(whiteKeyDegree(71, -6)).toBe(4);
  });
});

describe("nameOf and noteNameIn", () => {
  it("names a written note by its letter and an ASCII mark", () => {
    expect(nameOf(spell(60, 0))).toBe("C");
    expect(nameOf(spell(61, 0))).toBe("C#");
    expect(nameOf(spell(63, 0))).toBe("Eb");
    expect(nameOf(spell(63, 0), true)).toBe("Eb4");
  });

  it("counts the octave by the written letter", () => {
    // B♯ and C♭ sit across the octave line from the key that plays them.
    expect(nameOf({ step: -2, alter: -1 }, true)).toBe("Cb4"); // sounds B3
    expect(nameOf({ step: -3, alter: 1 }, true)).toBe("B#3"); // sounds C4
  });

  it("names a black key in the key the piece is in", () => {
    // Three flats: the keys a bare number calls D#, G# and A#.
    expect(noteNameIn(63, -3)).toBe("Eb4");
    expect(noteNameIn(68, -3)).toBe("Ab4");
    expect(noteNameIn(70, -3)).toBe("Bb4");
    // Four sharps.
    expect(noteNameIn(66, 4)).toBe("F#4");
    expect(noteNameIn(63, 4)).toBe("D#4");
  });

  it("takes the music's own writing of a black key over the key's habit", () => {
    // C major calls the key G♯ left to itself; a piece that writes it A♭ has an A♭ key.
    expect(noteNameIn(68, 0)).toBe("G#4");
    expect(noteNameIn(68, 0, { step: 3, alter: -1 })).toBe("Ab4");
  });

  it("calls a white key by its own letter, whatever is written on it", () => {
    // In every key: the same name a bare MIDI number has.
    for (let fifths = -7; fifths <= 7; fifths++) {
      for (let p = 21; p <= 108; p++) {
        if (![0, 2, 4, 5, 7, 9, 11].includes(p % 12)) continue;
        expect(noteNameIn(p, fifths), `${p} in ${fifths}`).toBe(noteName(p));
      }
    }
    // E major spells C♮ as B♯ on its own, a letter and an octave away: the key is C4.
    expect(nameOf(spell(60, 4), true)).toBe("B#3");
    expect(noteNameIn(60, 4)).toBe("C4");
    // And the F key stays F under a bar that writes its note as E♯.
    expect(noteNameIn(65, 2, { step: 0, alter: 1 })).toBe("F4");
  });
});

describe("tonicLetter and keyName", () => {
  it("walks the circle four letters at a time, both ways", () => {
    expect(tonicLetter(0)).toBe(0); // C
    expect(tonicLetter(1)).toBe(4); // G
    expect(tonicLetter(4)).toBe(2); // E — the key this was built for
    expect(tonicLetter(-1)).toBe(3); // F
    expect(tonicLetter(-2)).toBe(6); // B (flat)
  });

  it("names the signature the way the chip writes it", () => {
    expect(keyName(0)).toBe("C maj");
    expect(keyName(4)).toBe("E maj");
    expect(keyName(-1)).toBe("F maj");
    expect(keyName(-5)).toBe("Db maj");
  });

  it("has a name for every signature and clamps beyond them", () => {
    for (let f = -7; f <= 7; f++) expect(keyName(f)).toMatch(/^[A-G][b#]? maj$/);
    expect(keyName(99)).toBe(keyName(7));
    expect(keyName(-99)).toBe(keyName(-7));
  });
});

describe("beamGroups", () => {
  const notes = (spec: Array<[number, BeamCandidate["figure"]]>): BeamCandidate[] =>
    spec.map(([beat, figure]) => ({ beat, figure }));

  it("beams a pair of eighths inside one beat", () => {
    const g = beamGroups(notes([[0, "eighth"], [0.5, "eighth"]]), 4);
    expect(g).toEqual([{ members: [0, 1], beams: 1 }]);
  });

  it("beams a run of eighths in fours, across the beat line", () => {
    // Printed music beams running quavers to the half-bar, not the beat — the
    // beat-by-beat version comes out as a row of two-note groups and is what
    // made the trainer's staff not read like a piano part.
    const g = beamGroups(
      notes([[0, "eighth"], [0.5, "eighth"], [1, "eighth"], [1.5, "eighth"]]),
      4,
    );
    expect(g).toEqual([{ members: [0, 1, 2, 3], beams: 1 }]);
  });

  it("beams two eighths that straddle a beat line inside one half-bar", () => {
    // The consequence of the rule above, and the reason a lone run is carried
    // as far as the join: neither of these fills its own beat.
    const g = beamGroups(notes([[0.5, "eighth"], [1, "eighth"]]), 4);
    expect(g).toEqual([{ members: [0, 1], beams: 1 }]);
  });

  it("stops a beam at a silence", () => {
    // The printed score breaks its beam either side of a quaver rest rather
    // than carrying one over the top of it: a beam spanning a rest reads as a
    // run of notes that is not there. Without the rest these four would be
    // one group of four, by the half-bar rule above.
    // Quaver, quaver, quaver rest, quaver, quaver — the shape the Lavoe bar
    // has. A rest always falls strictly between two onsets, never on one.
    const run = notes([[0, "eighth"], [0.5, "eighth"], [1.5, "eighth"], [2, "eighth"]]);
    // Told nothing about the silence, the half-bar rule sweeps all three
    // quavers of the first half into one beam, straight over the rest.
    expect(beamGroups(run, 4)).toEqual([{ members: [0, 1, 2], beams: 1 }]);
    // Told about it, the beam stops and the stranded quaver takes its flag.
    expect(beamGroups(run, 4, [1])).toEqual([{ members: [0, 1], beams: 1 }]);
  });

  it("leaves a note alone when a rest strands it", () => {
    // Break a pair and neither half can beam to anything, so both take flags.
    const pair = notes([[0, "eighth"], [0.5, "eighth"]]);
    expect(beamGroups(pair, 4, [0.25])).toEqual([]);
  });

  it("ignores a rest that falls outside the run", () => {
    const four = notes([[0, "eighth"], [0.5, "eighth"], [1, "eighth"], [1.5, "eighth"]]);
    expect(beamGroups(four, 4, [3.5])).toEqual([{ members: [0, 1, 2, 3], beams: 1 }]);
  });

  it("never beams across the half-bar", () => {
    // Which is the line the beat line used to be: a beam may cross beat 1 and
    // may not cross beat 2.
    expect(beamGroups(notes([[1.5, "eighth"], [2, "eighth"]]), 4)).toEqual([]);
    const full = beamGroups(
      notes([
        [0, "eighth"], [0.5, "eighth"], [1, "eighth"], [1.5, "eighth"],
        [2, "eighth"], [2.5, "eighth"], [3, "eighth"], [3.5, "eighth"],
      ]),
      4,
    );
    expect(full).toEqual([
      { members: [0, 1, 2, 3], beams: 1 },
      { members: [4, 5, 6, 7], beams: 1 },
    ]);
  });

  it("keeps sixteenths on the beat, where the subdivision has to read", () => {
    // Only plain eighths join. Eight sixteenths are two groups of four, not
    // one of eight — the join is deliberately the narrower rule.
    const g = beamGroups(
      notes([
        [0, "sixteenth"], [0.25, "sixteenth"], [0.5, "sixteenth"], [0.75, "sixteenth"],
        [1, "sixteenth"], [1.25, "sixteenth"], [1.5, "sixteenth"], [1.75, "sixteenth"],
      ]),
      4,
    );
    expect(g).toEqual([
      { members: [0, 1, 2, 3], beams: 2 },
      { members: [4, 5, 6, 7], beams: 2 },
    ]);
  });

  it("keeps a metre the half-bar does not divide on the beat", () => {
    // 3/4 has no half-bar to beam to, so the beat stands.
    const g = beamGroups(
      notes([[0, "eighth"], [0.5, "eighth"], [1, "eighth"], [1.5, "eighth"]]),
      3,
    );
    expect(g).toEqual([
      { members: [0, 1], beams: 1 },
      { members: [2, 3], beams: 1 },
    ]);
  });

  it("leaves a single eighth to its own flag", () => {
    expect(beamGroups(notes([[0, "eighth"]]), 4)).toEqual([]);
  });

  it("breaks a group on a quarter, which has no beam to share", () => {
    const g = beamGroups(
      notes([[0, "eighth"], [0.5, "eighth"], [1, "quarter"], [2, "eighth"], [2.5, "eighth"]]),
      4,
    );
    expect(g).toEqual([
      { members: [0, 1], beams: 1 },
      { members: [3, 4], beams: 1 },
    ]);
  });

  it("beams four sixteenths with two beams", () => {
    const g = beamGroups(
      notes([[0, "sixteenth"], [0.25, "sixteenth"], [0.5, "sixteenth"], [0.75, "sixteenth"]]),
      4,
    );
    expect(g).toEqual([{ members: [0, 1, 2, 3], beams: 2 }]);
  });

  it("shares only the beams the whole group carries", () => {
    // A dotted eighth and a sixteenth share one beam; the second's extra beam
    // is the broken stub handoff 10 §1.4.2 describes, drawn by the renderer.
    const g = beamGroups(notes([[0, "eighth"], [0.75, "sixteenth"]]), 4);
    expect(g).toEqual([{ members: [0, 1], beams: 1 }]);
  });

  it("counts beats and half-bars from wherever the bar is", () => {
    // The score hands in one bar's worth at a time, at its place in the
    // pattern — the third bar's quavers group exactly as the first's do.
    const g = beamGroups(
      notes([
        [8, "eighth"], [8.5, "eighth"], [9, "eighth"], [9.5, "eighth"],
        [10, "eighth"], [10.5, "eighth"],
      ]),
      4,
    );
    expect(g).toEqual([
      { members: [0, 1, 2, 3], beams: 1 },
      { members: [4, 5], beams: 1 },
    ]);
  });

  it("counts beams per figure the way the font's flags do", () => {
    expect(FIGURE_BEAMS.quarter).toBe(0);
    expect(FIGURE_BEAMS.eighth).toBe(1);
    expect(FIGURE_BEAMS.sixteenth).toBe(2);
  });
});

describe("degreeRowDrop", () => {
  // The renderer's own numbers: the handoff's 35px drop, its own 3.5px of
  // clearance and a 12px digit, under a staff whose half space is 8.5px. What
  // the row clears here is a notehead at `step`: its bottom edge is the ink.
  const drop = (step: number) => degreeRowDrop(Math.max(0, (1 - step) * 8.5), 35, 3.5, 12);

  it("leaves the row where the handoff puts it when the music stays clear", () => {
    // Everything from C4 up, C4 included — its head bottoms out 25.5px down
    // and the row's box starts at 29. That the two meet exactly is why the
    // clearance is read off the handoff's drop instead of being chosen.
    for (const step of [0, 2, 4, 8, -1, -2]) expect(drop(step)).toBe(35);
  });

  it("pushes the row clear of a note that would sit on its own digit", () => {
    // A3 at step -4 puts its notehead *centre* 34px down, one pixel off the
    // row's centre — the collision this exists for.
    expect(drop(-4)).toBeGreaterThan(35);
    expect(drop(-3)).toBeGreaterThan(35);
  });

  it("moves no further than it has to", () => {
    // The head's bottom edge, the clearance, then half the digit.
    expect(drop(-4)).toBeCloseTo(4 * 8.5 + 8.5 + 3.5 + 6, 6);
  });

  it("treats C4 as the boundary the design's own number sets", () => {
    // One step lower and the row has to give; C4 itself never does.
    expect(drop(-2)).toBe(35);
    expect(drop(-3)).toBeGreaterThan(35);
  });

  it("keeps going down as the music does", () => {
    const deeper = [-4, -6, -8, -10].map(drop);
    for (let i = 1; i < deeper.length; i++) expect(deeper[i]).toBeGreaterThan(deeper[i - 1]);
  });

  it("is never above the handoff's own drop, however high the music sits", () => {
    for (const step of [10, 14, 20]) expect(drop(step)).toBe(35);
  });

  it("clears whatever hangs lowest, not only a notehead", () => {
    // A lower voice's middle C: the head ends 25.5px down and the row would
    // stay, but its stem goes on to 76 — and the row goes under that.
    expect(degreeRowDrop(76, 35, 3.5, 12)).toBeCloseTo(76 + 3.5 + 6, 6);
  });
});

describe("degreeRowFit", () => {
  // The renderer's own numbers: the design's 12px digits 4px apart, squeezed
  // no further than 9px and 2px, in a face whose characters are 0.6 of its
  // size wide, at the zoom's 34 pixels between the closest two beats.
  const ideal = { size: 12, gap: 4 };
  const least = { size: 9, gap: 2 };
  const fit = (groups: { beat: number; count: number; chars: number }[], pxPerBeat = 68) =>
    degreeRowFit(groups, 4, pxPerBeat, 0.6, ideal, least);
  /** A group of `count` digits, `sharps` of them with an accidental after. */
  const at = (beat: number, count: number, sharps = 0) => ({ beat, count, chars: count + sharps });
  /** How much clear space a setting leaves between two neighbouring groups. */
  const clear = (
    s: { size: number; gap: number },
    a: { count: number; chars: number },
    b: { count: number; chars: number },
    apart: number,
  ) => {
    const width = (g: { count: number; chars: number }) =>
      g.chars * 0.6 * s.size + (g.count - 1) * s.gap;
    return apart - (width(a) + width(b)) / 2;
  };

  it("is the design's own setting wherever the digits have room", () => {
    // A melody in quavers: one digit a beat, 34px apart.
    expect(fit([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((b) => at(b, 1)))).toEqual(ideal);
    // Triads a beat apart, which is what the design drew.
    expect(fit([0, 1, 2, 3].map((b) => at(b, 3)))).toEqual(ideal);
    // Nothing struck at all.
    expect(fit([])).toEqual(ideal);
  });

  it("closes a chord's digits up before it touches the type", () => {
    // A triad on each quaver: `3 6 1` is 29.6px wide at the design's setting
    // and the next one starts 34px on — one long number. The gap gives.
    const s = fit([at(0, 3), at(0.5, 3)]);
    expect(s.size).toBe(12);
    expect(s.gap).toBeLessThan(4);
    expect(s.gap).toBeGreaterThanOrEqual(2);
    // And what it gives is exactly enough: half the type's size between them.
    expect(clear(s, at(0, 3), at(0.5, 3), 34)).toBeCloseTo(6, 6);
  });

  it("only then sets the type smaller", () => {
    // `3 5# 7` on each quaver — the dominant of a minor key, which is in every
    // other bar of the montuno this was written for. No gap is small enough.
    const s = fit([at(0, 3, 1), at(0.5, 3, 1)]);
    expect(s.gap).toBe(2);
    expect(s.size).toBeLessThan(12);
    expect(s.size).toBeGreaterThan(9);
    expect(clear(s, at(0, 3, 1), at(0.5, 3, 1), 34)).toBeCloseTo(s.size / 2, 6);
  });

  it("is one setting for the whole row, decided by its tightest place", () => {
    // Fifteen bars of crotchets and one pair of crowded quavers: the row is
    // set for the pair, everywhere.
    const tight = fit([at(0, 3, 1), at(0.5, 3, 1)]);
    expect(fit([at(0, 1), at(1, 1), at(2, 3, 1), at(2.5, 3, 1), at(3, 1)])).toEqual(tight);
  });

  it("counts the pattern's last beat against its first, which follows it", () => {
    // A chord on the last quaver and one on the downbeat are neighbours every
    // time the pattern comes round.
    const wrapped = fit([at(0, 3), at(3.5, 3)]);
    expect(wrapped).toEqual(fit([at(0, 3), at(0.5, 3)]));
    // One chord in a four-beat pattern has only itself to clear, four beats on.
    expect(fit([at(0, 5, 2)])).toEqual(ideal);
  });

  it("stops at the least readable setting and lets the row collide", () => {
    // Six digits on each quaver do not fit at any size worth reading.
    expect(fit([at(0, 6, 2), at(0.5, 6, 2)])).toEqual(least);
  });
});

/**
 * A tie in the air between two heads, the staff's own clearance of 3 either
 * side. Left out, a note held on reads as a note struck again.
 */
describe("a tie's span", () => {
  const GAP = 3;

  it("stands its clearance from both heads where there is room", () => {
    // Heads 14.25 apart, edge to edge: the scrolling staff's closest two.
    expect(tieSpan(9.9, 24.15, GAP)).toEqual({ x0: 12.9, w: 24.15 - GAP - 12.9 });
    // And exactly four gaps of air is still room: its clearances, and its least length between them.
    expect(tieSpan(10, 22, GAP)).toEqual({ x0: 13, w: 6 });
  });

  it("gives up its clearances before its length where there is less", () => {
    // A line closed up to its pane leaves about 10 between two tied heads:
    // the tie keeps its 6 and stands 2 from each, where it was 4 long between 3 and 3.
    expect(tieSpan(10, 20, GAP)).toEqual({ x0: 12, w: 6 });
    // The same a hair above its least length, and well under its clearances.
    expect(tieSpan(10, 17.5, GAP)).toEqual({ x0: 10.75, w: 6 });
    // No jump where the room runs out: a hair under four gaps is a hair off.
    const near = tieSpan(10, 22 - 1e-6, GAP)!;
    expect(near.x0).toBeCloseTo(13, 5);
    expect(near.w).toBeCloseTo(6, 5);
  });

  it("is as long as the air where even its least length does not fit", () => {
    expect(tieSpan(10, 15.95, GAP)).toEqual({ x0: 10, w: 15.95 - 10 });
    expect(tieSpan(10, 12, GAP)).toEqual({ x0: 10, w: 2 });
    // And exactly its least length of air is exactly filled.
    expect(tieSpan(10, 16, GAP)).toEqual({ x0: 10, w: 6 });
  });

  it("is never left out while the heads leave any air at all", () => {
    for (const air of [0.001, 0.01, 0.1, ...Array.from({ length: 60 }, (_, i) => (i + 1) / 4)]) {
      const span = tieSpan(10, 10 + air, GAP);
      expect(span).not.toBeNull();
      expect(span!.w).toBeGreaterThan(0);
      // Inside the air, never over a head.
      expect(span!.x0).toBeGreaterThanOrEqual(10);
      expect(span!.x0 + span!.w).toBeLessThanOrEqual(10 + air + 1e-9);
      // As clear of the one head as of the other.
      expect(span!.x0 - 10).toBeCloseTo(10 + air - (span!.x0 + span!.w), 9);
    }
    // Heads that touch or overlap leave nowhere to draw one.
    expect(tieSpan(10, 10, GAP)).toBeNull();
    expect(tieSpan(10, 8, GAP)).toBeNull();
  });

  it("takes its least length from its clearance, whatever that is", () => {
    // Two clearances together: at a gap of 2 that is 4, where the staff's own 3 gives 6.
    expect(tieSpan(0, 20, 2)).toEqual({ x0: 2, w: 16 });
    expect(tieSpan(0, 8, 2)).toEqual({ x0: 2, w: 4 });
    expect(tieSpan(0, 7, 2)).toEqual({ x0: 1.5, w: 4 });
    expect(tieSpan(0, 3, 2)).toEqual({ x0: 0, w: 3 });
    expect(tieSpan(0, 18, 5)).toEqual({ x0: 4, w: 10 });
  });

  it("is never shorter with more air", () => {
    let last = 0;
    for (let air = 0.05; air <= 20; air += 0.05) {
      const w = tieSpan(10, 10 + air, GAP)!.w;
      expect(w).toBeGreaterThanOrEqual(last - 1e-9);
      last = w;
    }
  });
});

describe("barlineLead", () => {
  it("stands at the page's distance where the music before it leaves room", () => {
    // A crotchet before the barline: its ink ends 58px back.
    expect(barlineLead(31.7, 9.9, 58)).toBe(31.7);
    // Nothing before it at all — the count-in, or the run's first bar.
    expect(barlineLead(31.7, 9.9, Infinity)).toBe(31.7);
  });

  it("stands half way between the two inks where it does not", () => {
    // Quavers either side at the zoom's 34px: one head ends 24.1px back and
    // the next starts 9.9px back, and the line splits what is between them.
    expect(barlineLead(31.7, 9.9, 24.1)).toBeCloseTo(17, 6);
    // Which is always clear of both.
    const lead = barlineLead(31.7, 9.9, 24.1);
    expect(lead).toBeGreaterThan(9.9);
    expect(lead).toBeLessThan(24.1);
  });

  it("never stands further off than the page's distance", () => {
    for (const room of [40, 63.4, 80, 500]) {
      expect(barlineLead(31.7, 9.9, room)).toBeLessThanOrEqual(31.7);
    }
    // The changeover is where half way *is* that distance.
    expect(barlineLead(31.7, 9.9, 53.5)).toBeCloseTo(31.7, 6);
  });

  it("takes the seam where the two inks already meet", () => {
    // An accidental reaching 30px back from a downbeat whose neighbour's head
    // ends 24px back: they overlap, and the line goes down the middle of it.
    expect(barlineLead(38, 30, 24)).toBe(27);
  });
});

describe("the grand staff", () => {
  it("puts the bass staff's bottom line twelve steps under the treble's", () => {
    // Treble bottom is E4, bass bottom is G2, and everything in this module
    // counts from E4 — so one `spell` answers for either clef.
    expect(CLEF_STEP_OFFSET).toEqual({ treble: 0, bass: 12 });
    expect(staffStep(64) - staffStep(43)).toBe(CLEF_STEP_OFFSET.bass); // E4 over G2
    // Which puts the bass staff's own five lines back at 0, 2, 4, 6, 8.
    for (const [pitch, line] of [[43, 0], [47, 2], [50, 4], [53, 6], [57, 8]] as const) {
      expect(staffStep(pitch) + CLEF_STEP_OFFSET.bass).toBe(line);
    }
  });

  it("writes the signature two steps lower in the bass clef", () => {
    // The F# on the treble's top line sits on the bass's fourth line, and the
    // rest follow it down by the same third.
    for (const fifths of [-7, -3, -1, 1, 4, 7]) {
      const treble = signatureMarks(fifths);
      const bass = bassSignatureMarks(fifths);
      expect(bass.length).toBe(treble.length);
      bass.forEach((m, i) => {
        expect(m.accidental).toBe(treble[i].accidental);
        expect(m.step).toBe(treble[i].step - 2);
      });
    }
  });

  it("keeps every bass-clef accidental on the staff", () => {
    // The marks come back in the bass staff's *own* coordinates, so its five
    // lines are 0, 2, 4, 6, 8 exactly as the treble's are — an accidental
    // outside that would be hanging off the staff.
    //
    // Up to six either way. The seventh flat is the one exception: the whole
    // signature is written a third lower and F♭ lands a space under the bottom
    // line. No lesson has ever derived seven flats — `keySignatureFor` picks
    // the cheapest signature the notes allow — and drawing it a space low is a
    // better failure than moving six correct accidentals to rescue one.
    for (let fifths = -6; fifths <= 6; fifths++) {
      for (const m of bassSignatureMarks(fifths)) {
        expect(m.step).toBeGreaterThanOrEqual(0);
        expect(m.step).toBeLessThanOrEqual(8);
      }
    }
  });
});
