import { describe, expect, it } from "vitest";
import {
  buildScore,
  notesWritten,
  spellLength,
  type Score,
  type ScoreChord,
  type ScoreNote,
  type ScoreOptions,
} from "@/engine/score";
import type { Hand, StaffPlan } from "@/engine/hands";
import { QUICK_NOTE_GAP_PX, sheetPxPerBeat } from "@/engine/notation";

/**
 * The score: a pattern written out once, the way a printed page writes it.
 *
 * Everything the sheet draws comes out of this model, so this is where "does
 * it read like the print" is pinned — which figures, tied to what, in which
 * voice, with which stems, beams, rests, dots and accidentals. The fixtures
 * are written by hand; several are bars of the printed Lavoe transcription
 * the sheet was set beside, re-typed as beats and lengths.
 */

const TREBLE: StaffPlan = { clefs: ["treble"], strayLine: 60 };
const GRAND: StaffPlan = { clefs: ["treble", "bass"], strayLine: 60 };

const n = (lane: number, beat: number, written: number, hand?: Hand): ScoreNote => ({
  lane,
  beat,
  written,
  ...(hand ? { hand } : {}),
});

/** One bar of 4/4 on a treble staff in C, unless told otherwise. */
const write = (notes: ScoreNote[], o: Partial<ScoreOptions> = {}): Score =>
  buildScore(notes, { beatsPerBar: 4, loopBeats: 4, keyFifths: 0, staves: TREBLE, played: false, ...o });

/** A chord in a line: `~` for the rest of a tied note, a dot for a dotted figure. */
const shape = (c: ScoreChord): string =>
  `${c.struck ? "" : "~"}${c.beat}:${c.figure}${c.dotted ? "." : ""}`;
const shapes = (s: Score, staff = 0): string[] =>
  s.chords.filter((c) => c.staff === staff).map(shape);
const restsOf = (s: Score, staff = 0): string[] =>
  s.rests
    .filter((r) => r.staff === staff)
    .sort((a, b) => a.beat - b.beat)
    .map((r) => `${r.beat}:${r.figure}${r.shift ? (r.shift > 0 ? "+" : "") + r.shift : ""}`);
/** The lanes under a chord's heads, low to high. */
const lanesOf = (notes: ScoreNote[], c: ScoreChord): number[] =>
  c.heads.map((h) => notes[h.note].lane);

describe("spellLength", () => {
  const spelt = (beat: number, length: number, beatsPerBar = 4) =>
    spellLength(beat, length, beatsPerBar).map(
      (s) => `${s.beat}:${s.figure}${s.dotted ? "." : ""}`,
    );

  it("writes a length that fits where it stands as one figure", () => {
    expect(spelt(0, 4)).toEqual(["0:whole"]);
    expect(spelt(0, 3)).toEqual(["0:half."]);
    expect(spelt(2, 2)).toEqual(["2:half"]);
    expect(spelt(0, 1.5)).toEqual(["0:quarter."]);
    expect(spelt(3, 1)).toEqual(["3:quarter"]);
    expect(spelt(3.5, 0.5)).toEqual(["3.5:eighth"]);
    expect(spelt(0, 0.75)).toEqual(["0:eighth."]);
  });

  it("lets a figure sit across the middle of a pair of beats", () => {
    // Quaver, crotchet, quaver — and crotchet, minim, crotchet — are written
    // as they sound. The beat hidden is one the reader does not need.
    expect(spelt(0.5, 1)).toEqual(["0.5:quarter"]);
    expect(spelt(2.5, 1)).toEqual(["2.5:quarter"]);
    expect(spelt(1, 2)).toEqual(["1:half"]);
    expect(spelt(0.5, 1.5)).toEqual(["0.5:quarter."]);
  });

  it("ties across the half-bar rather than hiding it", () => {
    // A crotchet on the last quaver of beat two would hide beat three, which
    // is the beat a reader steers by. It is cut there and tied.
    expect(spelt(1.5, 1)).toEqual(["1.5:eighth", "2:eighth"]);
    // The longer one: a quaver tied to a dotted crotchet.
    expect(spelt(1.5, 2)).toEqual(["1.5:eighth", "2:quarter."]);
    // A dotted crotchet on beat two is a crotchet tied to a quaver.
    expect(spelt(1, 1.5)).toEqual(["1:quarter", "2:eighth"]);
  });

  it("keeps the beat in sight at the semiquaver too", () => {
    // The same rule one level down: nothing longer than a quaver may hide a
    // beat unless it starts on one.
    expect(spelt(0.25, 1)).toEqual(["0.25:eighth.", "1:sixteenth"]);
    expect(spelt(0.75, 1)).toEqual(["0.75:sixteenth", "1:eighth."]);
    expect(spelt(0.5, 0.75)).toEqual(["0.5:eighth", "1:sixteenth"]);
  });

  it("writes nothing across a barline", () => {
    expect(spelt(3, 2)).toEqual(["3:quarter", "4:quarter"]);
    expect(spelt(2, 6)).toEqual(["2:half", "4:whole"]);
    // Nine beats from the top: two bars and a crotchet.
    expect(spelt(0, 9)).toEqual(["0:whole", "4:whole", "8:quarter"]);
  });

  it("fills a bar of three with a dotted minim", () => {
    expect(spelt(0, 3, 3)).toEqual(["0:half."]);
    expect(spelt(3, 6, 3)).toEqual(["3:half.", "6:half."]);
  });

  it("gives a length no chain of figures can spell the one nearest it", () => {
    // A triplet's third of a beat. There are no tuplets here, and three tied
    // fragments would misstate the rhythm worse than one approximate figure.
    expect(spellLength(0, 1 / 3, 4)).toHaveLength(1);
    expect(spellLength(2 / 3, 1 / 3, 4)).toHaveLength(1);
  });
});

describe("a staff's rhythm", () => {
  // C minor's three flats, as the Lavoe parts are printed.
  const lavoe = (notes: ScoreNote[], o: Partial<ScoreOptions> = {}) =>
    write(notes, { keyFifths: -3, ...o });

  it("writes the Lavoe intro's first bar the way it is printed", () => {
    // Two quaver chords under one beam, a quaver rest, a quaver chord with a
    // flag, and two crotchet chords — every stem down.
    const chord = (beat: number, length: number, lanes = [72, 75]) =>
      lanes.map((lane) => n(lane, beat, length));
    const notes = [
      ...chord(0, 0.5),
      ...chord(0.5, 0.5),
      ...chord(1.5, 0.5),
      ...chord(2, 1),
      ...chord(3, 1, [70, 74]),
    ];
    const s = lavoe(notes);
    expect(shapes(s)).toEqual(["0:eighth", "0.5:eighth", "1.5:eighth", "2:quarter", "3:quarter"]);
    expect(restsOf(s)).toEqual(["1:eighth"]);
    expect(s.chords.every((c) => !c.up)).toBe(true);
    // One beam, over the first two; the quaver after the rest keeps its flag.
    expect(s.beams).toHaveLength(1);
    expect(s.beams[0].chords).toEqual([0, 1]);
    expect(s.beams[0].strokes).toEqual([{ level: 0, from: 0, to: 1, stub: 0 }]);
    expect(s.chords.map((c) => c.beam)).toEqual([0, 0, -1, -1, -1]);
    // Chords: both notes on one stem, and nothing tied, shifted or altered.
    expect(s.chords.every((c) => c.heads.length === 2 && c.struck && !c.shifted)).toBe(true);
    expect(s.chords.flatMap((c) => c.heads.map((h) => h.accidental))).toEqual(Array(10).fill(null));
    expect(lanesOf(notes, s.chords[4])).toEqual([70, 74]);
  });

  it("writes section C's bar with its dotted crotchet and its rest", () => {
    // Dotted crotchet, quaver, quaver rest, quaver, crotchet. The gap after
    // the first chord used to decide its figure, and a note shorter than its
    // slot came out longer than it is written.
    const pair = (beat: number, length: number, lanes = [65, 68]) =>
      lanes.map((lane) => n(lane, beat, length));
    const s = lavoe([
      ...pair(0, 1.5),
      ...pair(1.5, 0.5),
      ...pair(2.5, 0.5),
      ...pair(3, 1, [68, 72]),
    ]);
    expect(shapes(s)).toEqual(["0:quarter.", "1.5:eighth", "2.5:eighth", "3:quarter"]);
    expect(restsOf(s)).toEqual(["2:eighth"]);
    // The two quavers stand either side of a rest and of the half-bar: flags.
    expect(s.beams).toEqual([]);
    // F and A♭ under the middle line take their stems up; A♭ and C sit level
    // either side of it, and the tie goes down.
    expect(s.chords.map((c) => c.up)).toEqual([true, true, true, false]);
    // A dot beside each head of the dotted chord, each in its own space.
    expect(s.chords[0].heads.map((h) => h.dot)).toEqual([1, 3]);
    expect(s.chords[1].heads.map((h) => h.dot)).toEqual([null, null]);
  });

  it("beams a running montuno in fours, and no further", () => {
    const s = lavoe([67, 72, 75, 79, 67, 72, 75, 79].map((lane, i) => n(lane, i * 0.5, 0.5)));
    expect(s.beams.map((b) => b.chords)).toEqual([
      [0, 1, 2, 3],
      [4, 5, 6, 7],
    ]);
    expect(s.rests).toEqual([]);
  });

  it("takes a note that carries no length to the next one on its staff", () => {
    // A clip whose note-offs never came: each note is worth the gap after it,
    // and the last runs to the end of the pattern.
    expect(shapes(write([n(60, 0, 0), n(62, 1, 0), n(64, 2, 0), n(65, 3, 0)]))).toEqual([
      "0:quarter",
      "1:quarter",
      "2:quarter",
      "3:quarter",
    ]);
    expect(shapes(write([n(60, 0, 0), n(62, 2, 0)]))).toEqual(["0:half", "2:half"]);
  });

  it("stops a length at the end of the pattern, where it starts again", () => {
    const s = write([n(60, 2, 99)]);
    expect(shapes(s)).toEqual(["2:half"]);
    expect(restsOf(s)).toEqual(["0:half"]);
  });

  it("writes a silent bar as a bar's rest, and says that is what it is", () => {
    const s = write([n(60, 0, 4)], { loopBeats: 12 });
    expect(s.rests).toEqual([
      { staff: 0, beat: 4, figure: "whole", shift: 0, wholeBar: true, accompaniment: false },
      { staff: 0, beat: 8, figure: "whole", shift: 0, wholeBar: true, accompaniment: false },
    ]);
    // A rest inside a bar that has notes is an ordinary one.
    expect(write([n(60, 0, 2)]).rests).toEqual([
      { staff: 0, beat: 2, figure: "half", shift: 0, wholeBar: false, accompaniment: false },
    ]);
  });

  it("lists every beat something is drawn at, once", () => {
    // Chords and rests alike — and the zoom keeps the closest two of them
    // two staff spaces apart.
    const s = write([n(60, 0, 0.5), n(62, 0.5, 0.5), n(64, 1.5, 0.5), n(65, 2, 2)]);
    expect(s.beats).toEqual([0, 0.5, 1, 1.5, 2]);
    expect(s.gap).toBe(0.5);
    expect(s.loopBeats).toBe(4);
  });
});

describe("the gap the zoom keeps", () => {
  /**
   * The G bar of the practice El Día de Mi Suerte, put on one staff in C
   * minor: quavers, and twice a B passing up to the D through a C, as two
   * sixteenths. The first B carries its natural.
   */
  const G_BAR = [
    n(67, 0, 0.5),
    n(71, 0.5, 0.25),
    n(72, 0.75, 0.25),
    n(74, 1, 0.5),
    n(67, 1.5, 0.5),
    n(67, 2, 0.5),
    n(71, 2.5, 0.25),
    n(72, 2.75, 0.25),
    n(74, 3, 0.5),
    n(67, 3.5, 0.5),
  ];
  const inCMinor = (notes: ScoreNote[]) => write(notes, { keyFifths: -3 });
  /** The pixels a beat is drawn at, wherever the roll would draw fewer. */
  const zoom = (s: Score) => sheetPxPerBeat(s.gap, 0);

  it("gives two spaces to the pace a bar moves at", () => {
    const quavers = G_BAR.filter((x) => x.lane !== 72).map((x) => ({ ...x, written: 0.5 }));
    expect(inCMinor(quavers).gap).toBe(0.5);
    expect(zoom(inCMinor(quavers))).toBe(68);
  });

  it("sets a sixteenth passing through a bar of quavers closer, not the bar wider", () => {
    // Two spaces for the sixteenths would draw this bar twice as wide as the
    // same bar without them, and every bar of a lesson with one in it. They
    // stand as close as a printed page sets two heads instead, and the bar
    // is a fifth wider.
    const s = inCMinor(G_BAR);
    expect(s.chords[1].heads[0].accidental).toBe("natural");
    expect(zoom(s) * 0.25).toBeCloseTo(QUICK_NOTE_GAP_PX, 9);
    expect(zoom(s) / 68).toBeCloseTo(1.2, 9);
  });

  it("keeps a bar that runs in sixteenths at two spaces a sixteenth", () => {
    // A run is the pace of its bar, not something passing through it.
    const run = [72, 74, 76, 77, 79, 77, 76, 74, 72, 74, 76, 77, 79, 77, 76, 74];
    const s = write(run.map((lane, i) => n(lane, i / 4, 0.25)));
    expect(s.gap).toBe(0.25);
    expect(zoom(s)).toBe(136);
  });

  it("keeps the room an accidental needs before the quick note", () => {
    // C sharp in C major, passing from B to D: its sharp stands between them.
    const s = write(G_BAR.map((x) => (x.lane === 72 ? { ...x, lane: 73 } : x)));
    expect(s.chords[2].heads[0].accidental).toBe("sharp");
    expect(s.gap).toBe(0.25);
  });

  it("keeps two spaces between a note and itself struck again", () => {
    // The same line twice: one head would sit on the other.
    const s = inCMinor(G_BAR.map((x) => (x.lane === 72 ? { ...x, lane: 71 } : x)));
    expect(s.gap).toBe(0.25);
  });

  it("keeps two spaces beside a rest", () => {
    // A sixteenth rest, then the C: the rest needs its own room.
    const s = inCMinor([
      n(67, 0, 0.5),
      n(72, 0.75, 0.25),
      n(74, 1, 0.5),
      n(67, 1.5, 0.5),
      n(67, 2, 1),
      n(67, 3, 1),
    ]);
    expect(s.rests.map((r) => r.beat)).toEqual([0.5]);
    expect(s.gap).toBe(0.25);
  });
});

describe("ties", () => {
  it("ties a note held over the barline to the rest of itself", () => {
    const s = write([n(72, 3, 2)], { loopBeats: 8 });
    expect(shapes(s)).toEqual(["3:quarter", "~4:quarter"]);
    expect(s.chords[0].heads[0].tieTo).toBe(1);
    expect(s.chords[1].heads[0].tieTo).toBe(-1);
    // Only the first is struck: the second is the same note, still held.
    expect(s.chords.map((c) => c.struck)).toEqual([true, false]);
    expect(restsOf(s)).toEqual(["0:half", "2:quarter", "5:quarter", "6:half"]);
  });

  it("ties every note of a chord, the upper ones over and the lower under", () => {
    const notes = [n(72, 3, 2), n(76, 3, 2), n(79, 3, 2)];
    const s = write(notes, { loopBeats: 8 });
    expect(s.chords).toHaveLength(2);
    expect(s.chords[0].heads.map((h) => h.tieTo)).toEqual([1, 1, 1]);
    expect(s.chords[0].heads.map((h) => h.tieUp)).toEqual([false, false, true]);
  });

  it("curves a single note's tie away from its stem", () => {
    // C5 sits above the middle line: stem down, tie over.
    const high = write([n(72, 1.5, 1)]);
    expect(high.chords[0].up).toBe(false);
    expect(high.chords[0].heads[0].tieUp).toBe(true);
    // F4 sits below it: stem up, tie under.
    const low = write([n(65, 1.5, 1)]);
    expect(low.chords[0].up).toBe(true);
    expect(low.chords[0].heads[0].tieUp).toBe(false);
  });

  it("beams a tied quaver with its neighbours like any other", () => {
    // Quaver, then a crotchet off the beat that has to be cut at beat three.
    const s = write([n(72, 1, 0.5), n(74, 1.5, 1), n(76, 2.5, 0.5)]);
    expect(shapes(s)).toEqual(["1:eighth", "1.5:eighth", "~2:eighth", "2.5:eighth"]);
    expect(s.beams.map((b) => b.chords)).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });
});

describe("voices", () => {
  it("keeps a hand that plays one thing at a time in one voice", () => {
    // Stride: a bass note, then the chord, then the next — nothing overlaps.
    const s = write(
      [n(36, 0, 1), n(52, 1, 1), n(55, 1, 1), n(43, 2, 1), n(52, 3, 1), n(55, 3, 1)],
      { staves: { clefs: ["bass"], strayLine: 60 } },
    );
    expect(shapes(s)).toEqual(["0:quarter", "1:quarter", "2:quarter", "3:quarter"]);
    expect(s.rests).toEqual([]);
    // One voice: each stem goes the way its own notes ask.
    expect(s.chords.map((c) => c.up)).toEqual([true, false, true, false]);
  });

  it("opens a second voice for a note held under moving ones", () => {
    const notes = [n(60, 0, 4), n(76, 0, 1), n(77, 1, 1), n(79, 2, 1), n(81, 3, 1)];
    const s = write(notes);
    // The held note is written at its own length, not at the melody's.
    expect(shapes(s)).toEqual(["0:whole", "0:quarter", "1:quarter", "2:quarter", "3:quarter"]);
    expect(lanesOf(notes, s.chords[0])).toEqual([60]);
    // Upper voice stems up, lower down, whatever the notes would ask alone:
    // the A above the staff would point down by itself.
    expect(s.chords.map((c) => c.up)).toEqual([false, true, true, true, true]);
    expect(s.rests).toEqual([]);
  });

  it("writes a note that runs a little into the next as legato, not as two voices", () => {
    const s = write([n(72, 0, 1.25), n(74, 1, 1)]);
    expect(shapes(s)).toEqual(["0:quarter", "1:quarter"]);
    expect(restsOf(s)).toEqual(["2:half"]);
  });

  it("gives a third length struck with two others to the nearer voice", () => {
    const notes = [n(60, 0, 4), n(64, 0, 2), n(67, 0, 1)];
    const s = write(notes);
    expect(s.chords).toHaveLength(2);
    expect(lanesOf(notes, s.chords[0])).toEqual([60]);
    // The crotchet joins the minim's stem, and is written a minim.
    expect(lanesOf(notes, s.chords[1])).toEqual([64, 67]);
    expect(s.chords[1].figure).toBe("half");
  });

  it("cuts a note short when a third line arrives over two", () => {
    const notes = [n(60, 0, 4), n(76, 0, 2), n(79, 1, 1)];
    const s = write(notes);
    expect(shapes(s)).toEqual(["0:whole", "0:quarter", "1:quarter"]);
    expect(lanesOf(notes, s.chords[1])).toEqual([76]);
  });

  /** Bar 72 of the performance of El Día de Mi Suerte, as the grid puts it. */
  const uneven = [n(79, 0, 0.5), n(77, 1, 0.5), n(74, 1, 1), n(72, 2, 0.5), n(75, 3, 0.5), n(72, 3, 1)];

  it("writes a played chord let go unevenly as the chord it is", () => {
    // One finger off a quaver before the other: one chord, as long as the one
    // that stayed down, and not a voice either way with rests under it.
    const s = write(uneven, { played: true });
    expect(shapes(s)).toEqual(["0:eighth", "1:quarter", "2:eighth", "3:quarter"]);
    expect(lanesOf(uneven, s.chords[1])).toEqual([74, 77]);
    expect(lanesOf(uneven, s.chords[3])).toEqual([72, 75]);
    expect(restsOf(s)).toEqual(["0.5:eighth", "2.5:eighth"]);
  });

  it("takes a written clip's two lengths at their word", () => {
    const s = write(uneven);
    expect(s.chords.filter((c) => c.beat === 1).map((c) => c.figure).sort()).toEqual(["eighth", "quarter"]);
  });

  it("keeps a played note short where it was let go in the first half of the chord", () => {
    const s = write([n(60, 0, 4), n(76, 0, 1), n(79, 0, 2)], { played: true });
    // The minim is half of the semibreve and joins it; the crotchet is a
    // quarter of it, and short on purpose.
    expect(shapes(s).sort()).toEqual(["0:quarter", "0:whole"]);
  });

  it("keeps a played note held under moving ones in a voice of its own", () => {
    const notes = [n(60, 0, 4), n(76, 0, 2), n(77, 2, 1), n(79, 3, 1)];
    expect(shapes(write(notes, { played: true }))).toEqual(shapes(write(notes)));
    expect(shapes(write(notes, { played: true }))).toEqual(["0:whole", "0:half", "2:quarter", "3:quarter"]);
  });

  it("reads a played chord's last note running into the next strike as legato", () => {
    const s = write([n(72, 0, 1.25), n(76, 0, 1), n(74, 1, 1)], { played: true });
    expect(shapes(s)).toEqual(["0:quarter", "1:quarter"]);
    expect(s.chords[0].heads).toHaveLength(2);
  });

  it("leaves a visiting voice's silences unwritten", () => {
    // A dotted crotchet under a bar of quavers sounds for under half of it:
    // its notes are written, and the bar's rests are not its to give.
    const s = write([n(60, 0, 1.5), ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => n(76, i * 0.5, 0.5))]);
    expect(s.chords[0].figure).toBe("quarter");
    expect(s.chords[0].dotted).toBe(true);
    expect(s.rests).toEqual([]);
  });

  it("moves a voice's rest clear of the other voice while that one sounds", () => {
    // The lower voice's minim, then its minim of silence under the melody.
    const s = write([n(60, 0, 2), ...[0, 1, 2, 3].map((i) => n(76, i, 1))]);
    expect(restsOf(s)).toEqual(["2:half-4"]);
  });

  it("writes a silence both voices share once, where a rest always sits", () => {
    const s = write([n(60, 0, 2), n(76, 0, 0.5), n(77, 0.5, 0.5), n(79, 1, 0.5), n(81, 1.5, 0.5)]);
    expect(restsOf(s)).toEqual(["2:half"]);
  });

  it("stands two rests apart where the voices fall silent together and one comes back first", () => {
    // Both stop on the fourth beat; the lower one plays again on its second
    // half. Its quaver rest sat in the usual place, on the upper's crotchet.
    const s = write([n(79, 0, 3), ...[64, 65, 67, 65, 64, 65].map((l, i) => n(l, i * 0.5, 0.5)), n(64, 3.5, 0.5)]);
    expect(restsOf(s)).toEqual(expect.arrayContaining(["3:eighth-4", "3:quarter+4"]));
    expect(s.rests).toHaveLength(2);
  });

  it("sends a dot past the heads of the voice that stepped aside into its place", () => {
    // E dotted over a held D: the D stands to the right, where the dot goes.
    const met = write([n(76, 0, 1.5), n(77, 1.5, 0.5), n(74, 0, 2)]);
    expect(met.chords.find((c) => c.figure === "half")!.shifted).toBe(true);
    expect(met.chords.map((c) => c.dotsPast)).toEqual(met.chords.map((c) => (c.dotted ? "half" : null)));
    // D dotted over a held C: the C steps aside as well, but the D is on a
    // line, so its dot is in the space above and clear of it.
    const clear = write([n(74, 0, 1.5), n(76, 1.5, 0.5), n(72, 0, 2)]);
    expect(clear.chords.find((c) => c.figure === "half")!.shifted).toBe(true);
    expect(clear.chords.every((c) => c.dotsPast === null)).toBe(true);
  });

  it("steps the lower voice aside where its head would land on the upper's", () => {
    // A second apart: D under E.
    const second = write([n(74, 0, 2), n(76, 0, 0.5), n(76, 0.5, 0.5), n(76, 1, 0.5), n(76, 1.5, 0.5)]);
    expect(second.chords[0].shifted).toBe(true);
    expect(second.chords[1].shifted).toBe(false);
    // The same note in both voices, one hollow and one filled, cannot share a
    // head either.
    const unison = write([n(76, 0, 2), n(76, 0, 0.5), n(77, 0.5, 0.5), n(79, 1, 0.5), n(81, 1.5, 0.5)]);
    expect(unison.chords.find((c) => c.figure === "half")!.shifted).toBe(true);
    // Far enough apart, nothing moves.
    const clear = write([n(60, 0, 2), n(76, 0, 0.5), n(76, 0.5, 0.5), n(76, 1, 0.5), n(76, 1.5, 0.5)]);
    expect(clear.chords.some((c) => c.shifted)).toBe(false);
  });
});

describe("two hands", () => {
  it("writes each hand on its own staff, with its own rhythm", () => {
    // Right hand in quavers over a left hand in minims. They used to share
    // one set of figures, keyed by the beat.
    const s = write(
      [
        ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => n(72 + (i % 3), i * 0.5, 0.5, "R")),
        n(48, 0, 2, "L"),
        n(43, 2, 2, "L"),
      ],
      { staves: GRAND },
    );
    expect(shapes(s, 0)).toHaveLength(8);
    expect(shapes(s, 1)).toEqual(["0:half", "2:half"]);
    expect(s.rests).toEqual([]);
    // In time order, upper staff first where they strike together.
    expect(s.chords.slice(0, 2).map((c) => c.staff)).toEqual([0, 1]);
  });

  it("puts a note on its hand's staff wherever it reaches", () => {
    // The left hand's F4 is written on the bass staff, three ledgers up.
    const s = write([n(65, 0, 4, "L"), n(77, 0, 4, "R")], { staves: GRAND });
    const left = s.chords.find((c) => c.staff === 1)!;
    // F4 on the bass staff: its bottom line is G2, so F4 is thirteen steps up.
    expect(left.heads[0].step).toBe(13);
    expect(s.chords.find((c) => c.staff === 0)!.heads[0].step).toBe(8);
  });

  it("rests a hand that has nothing in a bar", () => {
    const s = write([n(72, 0, 4, "R"), n(72, 4, 4, "R"), n(48, 0, 4, "L")], {
      staves: GRAND,
      loopBeats: 8,
    });
    expect(s.rests).toEqual([
      { staff: 1, beat: 4, figure: "whole", shift: 0, wholeBar: true, accompaniment: false },
    ]);
  });
});

describe("what hangs off a head", () => {
  it("writes an accidental once a bar, and again in the next", () => {
    const s = write([n(66, 0, 1), n(66, 1, 1), n(65, 2, 1), n(66, 3, 1), n(66, 4, 4)], {
      loopBeats: 8,
    });
    expect(s.chords.map((c) => c.heads[0].accidental)).toEqual([
      "sharp",
      null,
      "natural",
      "sharp",
      "sharp",
    ]);
  });

  it("does not repeat an accidental on the rest of a tied note", () => {
    // F♯ held over the barline, then struck again in the new bar: the tied
    // head is the same note still sounding, the struck one is a new bar's.
    const s = write([n(66, 3, 2), n(66, 6, 1)], { loopBeats: 8 });
    expect(shapes(s)).toEqual(["3:quarter", "~4:quarter", "6:quarter"]);
    expect(s.chords.map((c) => c.heads[0].accidental)).toEqual(["sharp", null, "sharp"]);
  });

  it("keeps each staff's accidentals to itself", () => {
    const s = write([n(66, 0, 2, "R"), n(54, 2, 2, "L")], { staves: GRAND });
    expect(s.chords.map((c) => c.heads[0].accidental)).toEqual(["sharp", "sharp"]);
  });

  it("stands close accidentals in columns, from the top note down", () => {
    // F♯ and A♯ a third apart cannot stand one above the other.
    const third = write([n(66, 0, 4), n(70, 0, 4)]);
    expect(third.chords[0].heads.map((h) => h.accidentalColumn)).toEqual([1, 0]);
    // An octave apart they can.
    const octave = write([n(66, 0, 4), n(78, 0, 4)]);
    expect(octave.chords[0].heads.map((h) => h.accidentalColumn)).toEqual([0, 0]);
    // Three in a stack: the outer two share a column once they are a seventh
    // apart, and the one between steps out.
    const three = write([n(61, 0, 4), n(66, 0, 4), n(73, 0, 4)]);
    expect(three.chords[0].heads.map((h) => h.accidentalColumn)).toEqual([0, 1, 0]);
  });

  it("sets the other note of a second on the far side of the stem", () => {
    // Stem up: the upper of the pair goes right of it.
    const up = write([n(65, 0, 4), n(67, 0, 4)]);
    expect(up.chords[0].up).toBe(true);
    expect(up.chords[0].heads.map((h) => h.flipped)).toEqual([false, true]);
    // Stem down: the lower goes left of it.
    const down = write([n(72, 0, 4), n(74, 0, 4)]);
    expect(down.chords[0].up).toBe(false);
    expect(down.chords[0].heads.map((h) => h.flipped)).toEqual([true, false]);
    // A third is not a second.
    expect(write([n(65, 0, 4), n(69, 0, 4)]).chords[0].heads.some((h) => h.flipped)).toBe(false);
  });

  it("puts every dot in a space of its own", () => {
    // Notes in spaces keep their dots beside them.
    expect(write([n(65, 0, 3), n(69, 0, 3)]).chords[0].heads.map((h) => h.dot)).toEqual([1, 3]);
    // Notes on lines take the space above.
    expect(write([n(64, 0, 3), n(67, 0, 3)]).chords[0].heads.map((h) => h.dot)).toEqual([1, 3]);
    // A second: the note in the space keeps its own, so the one on the line
    // under it has to take the space below.
    expect(write([n(71, 0, 3), n(72, 0, 3)]).chords[0].heads.map((h) => h.dot)).toEqual([3, 5]);
    // Undotted figures have none.
    expect(write([n(65, 0, 2)]).chords[0].heads[0].dot).toBeNull();
  });
});

describe("beams", () => {
  it("points a group by the note furthest from the middle line", () => {
    // Three low notes and one just over the line: up, all four together.
    const s = write([60, 62, 64, 72].map((lane, i) => n(lane, i * 0.5, 0.5)));
    expect(s.beams[0].up).toBe(true);
    expect(s.chords.every((c) => c.up)).toBe(true);
  });

  it("stubs the semiquaver of a dotted pair back toward its quaver", () => {
    const s = write([n(72, 0, 0.75), n(74, 0.75, 0.25)]);
    expect(s.beams[0].depth).toBe(2);
    expect(s.beams[0].strokes).toEqual([
      { level: 0, from: 0, to: 1, stub: 0 },
      { level: 1, from: 1, to: 1, stub: -1 },
    ]);
  });

  it("stubs it forward when the short note comes first", () => {
    const s = write([n(72, 0, 0.25), n(74, 0.25, 0.75)]);
    expect(s.beams[0].strokes).toEqual([
      { level: 0, from: 0, to: 1, stub: 0 },
      { level: 1, from: 0, to: 0, stub: 1 },
    ]);
  });

  it("shares the second stroke between two semiquavers after a quaver", () => {
    // It used to draw each its own stub.
    const s = write([n(72, 0, 0.5), n(74, 0.5, 0.25), n(76, 0.75, 0.25)]);
    expect(s.beams[0].strokes).toEqual([
      { level: 0, from: 0, to: 2, stub: 0 },
      { level: 1, from: 1, to: 2, stub: 0 },
    ]);
  });

  it("gives each voice its own beams, pointing its own way", () => {
    const s = write([n(60, 0, 2), ...[0, 1, 2, 3].map((i) => n(76, i * 0.5, 0.5))]);
    expect(s.beams).toHaveLength(1);
    expect(s.beams[0].up).toBe(true);
    // The beam lists its chords by their place in the score.
    expect(s.beams[0].chords.map((i) => s.chords[i].beat)).toEqual([0, 0.5, 1, 1.5]);
    expect(s.beams[0].chords.every((i) => s.chords[i].figure === "eighth")).toBe(true);
  });
});

describe("the degree row", () => {
  /** The row as it reads: one string of digits per struck beat. */
  const row = (s: Score): string[] =>
    s.degrees.map((d) => `${d.beat}:${d.parts.map((q) => q.label).join(" ")}`);

  it("names what is struck at each beat, low to high", () => {
    // C major, then its dominant: 1 3 5, and 5 7 2 read up from the G.
    const s = write([n(60, 0, 2), n(64, 0, 2), n(67, 0, 2), n(67, 2, 2), n(71, 2, 2), n(74, 2, 2)]);
    expect(row(s)).toEqual(["0:1 3 5", "2:5 7 2"]);
  });

  it("names each degree once, however many octaves it is struck in", () => {
    // A montuno's chord: both hands, the same three notes an octave apart.
    const notes = [48, 51, 55].flatMap((lane) => [n(lane, 0, 0.5, "L"), n(lane + 12, 0, 0.5, "R")]);
    const s = write(notes, { keyFifths: -3, staves: GRAND });
    // C minor in three flats: 6 1 3 of E♭.
    expect(row(s)).toEqual(["0:6 1 3"]);
    // Each named for the lowest note that has it.
    expect(s.degrees[0].parts.map((q) => notes[q.note].lane)).toEqual([48, 51, 55]);
  });

  it("names a beat once for both staves", () => {
    // The left hand's bass note and the right hand's third are one group.
    const s = write([n(48, 0, 1, "L"), n(64, 0, 1, "R"), n(67, 0, 1, "R")], { staves: GRAND });
    expect(row(s)).toEqual(["0:1 3 5"]);
  });

  it("says nothing where a note is only held", () => {
    // A note tied over the barline is struck once.
    const s = write([n(60, 3, 2), n(64, 5, 1)], { loopBeats: 8 });
    expect(row(s)).toEqual(["3:1", "5:3"]);
  });

  it("calls a note what the staff above it writes", () => {
    // In C: the A♭ of an F minor bar is 6b, and the G♯ that leads to A is 5#.
    expect(row(write([n(65, 0, 2), n(68, 0, 2), n(72, 0, 2)]))).toEqual(["0:4 6b 1"]);
    expect(row(write([n(68, 0, 1), n(69, 1, 3)]))).toEqual(["0:5#", "1:6"]);
  });

  it("names a degree for the player's own note where the other hand has it too", () => {
    // A right-hand step: the left hand's C is the app's, the right hand's is asked for.
    const notes: ScoreNote[] = [
      { ...n(48, 0, 1, "L"), accompaniment: true },
      n(60, 0, 1, "R"),
      n(64, 0, 1, "R"),
    ];
    const s = write(notes, { staves: GRAND });
    expect(row(s)).toEqual(["0:1 3"]);
    expect(s.degrees[0].parts.map((q) => q.note)).toEqual([1, 2]);
    // With only the other hand on a degree, it is named for that hand's note.
    const alone: ScoreNote[] = [{ ...n(43, 0, 1, "L"), accompaniment: true }, n(60, 0, 1, "R")];
    expect(write(alone, { staves: GRAND }).degrees[0].parts).toEqual([
      { label: "5", note: 0 },
      { label: "1", note: 1 },
    ]);
  });
});

describe("the other hand's silences", () => {
  const theirs = (lane: number, beat: number, written: number): ScoreNote => ({
    ...n(lane, beat, written, "L"),
    accompaniment: true,
  });
  const quiet = (s: Score, staff: number): boolean[] =>
    s.rests.filter((r) => r.staff === staff).map((r) => r.accompaniment);

  it("are that hand's, on the staff it has to itself", () => {
    // A right-hand step: both hands rest on beat two, and the left hand's bar
    // two is empty. The left hand's rests are marked; the right hand's are not.
    const s = write(
      [n(72, 0, 1, "R"), n(72, 2, 2, "R"), n(72, 4, 4, "R"), theirs(48, 0, 1), theirs(48, 2, 2)],
      { staves: GRAND, loopBeats: 8 },
    );
    expect(quiet(s, 0)).toEqual([false]);
    expect(quiet(s, 1)).toEqual([true, true]);
    expect(s.rests.filter((r) => r.staff === 1).map((r) => r.wholeBar)).toEqual([false, true]);
  });

  it("are nobody's in a lesson played with both hands", () => {
    const s = write([n(72, 0, 1, "R"), n(48, 0, 1, "L")], { staves: GRAND });
    expect(s.rests.every((r) => !r.accompaniment)).toBe(true);
  });
});

describe("the notes written in a stretch of a run", () => {
  /** Pairs as `pass:index`, in the order they come. */
  const pairs = (list: number[]): string[] =>
    Array.from({ length: list.length / 2 }, (_, i) => `${list[2 * i]}:${list[2 * i + 1]}`);

  // Eight bars: a chord struck in bar 3 and held to the end of bar 5, with a
  // crotchet on every downbeat after it.
  const held = [n(60, 8, 12), n(64, 8, 12), n(67, 20, 1), n(67, 24, 1), n(67, 28, 1)];
  const score = write(held, { loopBeats: 32 });

  it("has a held note wherever it is written, however far back it was struck", () => {
    // Bar 5 alone: nothing is struck in it, and both notes of the chord stand
    // there, tied from the bars before.
    expect(pairs(notesWritten(score, 16, 19, 1))).toEqual(["0:0", "0:1"]);
    // Bars 5 to 8: the chord's two notes once each, then what is struck.
    expect(pairs(notesWritten(score, 16, 32, 1))).toEqual(["0:0", "0:1", "0:2", "0:3", "0:4"]);
    // From bar 6 the chord is over.
    expect(pairs(notesWritten(score, 20, 32, 1))).toEqual(["0:2", "0:3", "0:4"]);
  });

  it("goes round with the run, and not past either end of it", () => {
    // The last bar of one time round and the first three of the next.
    expect(pairs(notesWritten(score, 28, 43, 3))).toEqual(["0:4", "1:0", "1:1"]);
    expect(pairs(notesWritten(score, -8, 8, 3))).toEqual(["0:0", "0:1"]);
    expect(pairs(notesWritten(score, 88, 120, 3))).toEqual(["2:3", "2:4"]);
    expect(notesWritten(score, 96, 120, 3)).toEqual([]);
  });

  it("names every note of a real lesson's score somewhere", () => {
    const all = pairs(notesWritten(score, 0, 64, 2));
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBe(2 * held.length);
  });
});
