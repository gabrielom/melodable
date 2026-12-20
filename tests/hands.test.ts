import { describe, expect, it } from "vitest";
import {
  describeStep,
  handFacts,
  handsOf,
  inferHands,
  staffOf,
  staffPlan,
  stepHandsFor,
  stepName,
} from "../src/engine/hands";
import { statedHands, midiToLesson, type ParsedMidi, type RawMidiNote } from "../src/engine/midi-file";
import { Scorer, lessonTargets } from "../src/engine/scoring";
import { noteInk } from "../src/views/lane-geometry";
import { PALETTE } from "../src/engine/theme";
import type { Lesson, NoteEvent } from "../src/engine/types";

/**
 * Handoff 15: each piano song part is learned right hand, left hand, then
 * both. These pin which notes belong to which hand, which steps a part has,
 * what a step says it plays, and that the other hand of a one-hand step is
 * drawn and played but never graded.
 */

const n = (time: number, pitch: number, extra: Partial<NoteEvent> = {}): NoteEvent => ({ time, pitch, ...extra });

/** A part like the frame's Part C: single notes on top, chords underneath. */
const PART: NoteEvent[] = [
  // Left hand: a chord on each beat, F2..B3.
  n(0, 41), n(0, 48), n(0, 53),
  n(1, 43), n(1, 50), n(1, 59),
  // Right hand: a melody, C5..A5.
  n(0, 72), n(0.5, 74), n(1, 81), n(1.5, 76),
];

/** Chords or single notes in a row: `step` beats apart, each `length` long. */
const run = (
  pitches: readonly (number | readonly number[])[],
  step = 1,
  length = step,
  from = 0,
): NoteEvent[] =>
  pitches.flatMap((p, i) =>
    (typeof p === "number" ? [p] : p).map((pitch) => n(from + i * step, pitch, { duration: length })),
  );

/** The hands a clip is read with, as one string in the order the notes were given. */
const read = (notes: NoteEvent[]) => inferHands(notes).join("");

describe("reading the hands off the music", () => {
  it("keeps chords underneath in the left hand and a melody on top in the right", () => {
    expect(read(PART)).toBe("LLLLLLRRRR");
  });

  it("keeps a single line in one hand, whichever side of middle C it wanders", () => {
    // A line of music is one hand's. Splitting it at middle C sent the notes
    // of one melody to two staves, a note at a time.
    expect(read(run([64, 62, 60, 57, 60, 64, 67, 64]))).toBe("RRRRRRRR"); // dips to A3
    expect(read(run([59, 60, 64]))).toBe("RRR");
    expect(read(run([57, 59, 60, 62, 60, 59, 57, 55]))).toBe("LLLLLLLL"); // mostly under it
    expect(read(run([36, 43, 48, 43, 36, 41, 45, 48]))).toBe("LLLLLLLL"); // a bass line
  });

  it("follows a montuno's hands above middle C", () => {
    // G3 B3 C4 D4 in the left hand, each against the octave above in the
    // right: the left hand's own C4 and D4 stay left.
    expect(read(run([[55, 67], [59, 71], [60, 72], [62, 74]]))).toBe("LRLRLRLR");
  });

  it("lets each hand go where no line across the page could follow", () => {
    // The two shapes of the Lavoe transcription that defeated a fixed split:
    // its mambo takes the left hand up to G4, and its section C brings the
    // right hand down to F4. Both hands are read right in both, so one clip
    // has a left-hand G4 on the lower staff and another a right-hand F4 on
    // the upper one.
    const mambo = run([[58, 74, 86], [62, 77, 89], [67, 82, 91], [62, 77, 89]], 0.5);
    expect(read(mambo)).toBe("LRRLRRLRRLRR");
    const sectionC = run([[53, 65, 68], [56, 68, 72], [53, 65, 68], [51, 63, 67]]);
    expect(read(sectionC)).toBe("LRRLRRLRRLRR");
  });

  it("does not split a chord one hand can hold", () => {
    expect(read(run([[53, 57, 60], [52, 55, 59], [57, 60, 64], [55, 59, 62]]))).toBe("LLLLLLLLLLLL");
    expect(read(run([[72, 84], [74, 86], [76, 88]]))).toBe("RRRRRR"); // right-hand octaves
    expect(read(run([[36, 48], [38, 50], [40, 52]]))).toBe("LLLLLL");
  });

  it("splits what one hand cannot", () => {
    // A bass note under a chord, struck together: a twelfth and more.
    expect(read(run([[36, 60, 64, 67], [41, 60, 65, 69]]))).toBe("LRRRLRRR");
    // Stride: the bass on the beat, the chord after it.
    expect(read(run([36, [60, 64, 67], 43, [60, 64, 67]], 1, 0.5))).toBe("LRRRLRRR");
  });

  it("keeps a held note in the hand that struck it", () => {
    // A bass note held for two bars under a melody that comes down to meet
    // it: nothing the melody does can hand the bass to the right hand.
    const held = [...run([36], 8, 8), ...run([64, 62, 60, 57, 55, 57, 60, 64])];
    expect(read(held)).toBe("LRRRRRRRR");
    // And a chord held in the left hand stays whole while the right moves.
    const under = [...run([[60, 64, 67]], 4, 4), ...run([72, 74, 76, 72])];
    expect(read(under)).toBe("LLLRRRR");
  });

  it("gives a leap of two octaves to the other hand", () => {
    expect(read(run([72, 74, 48, 72, 76], 1, 0.5))).toBe("RRLRR");
  });

  it("changes hands once on the way up a long arpeggio", () => {
    expect(read(run([36, 43, 48, 52, 55, 60, 64, 67, 72, 76, 79, 84], 0.5))).toBe("LLLLLRRRRRRR");
  });

  it("answers for nothing, and for one note", () => {
    expect(inferHands([])).toEqual([]);
    expect(inferHands([n(0, 72)])).toEqual(["R"]);
    expect(inferHands([n(0, 40)])).toEqual(["L"]);
  });
});

describe("handsOf", () => {
  it("reads the hands off the music when the clip says nothing", () => {
    expect(handsOf(PART).join("")).toBe("LLLLLLRRRR");
  });

  it("takes the hand a clip stated over anything the music would say", () => {
    expect(handsOf([n(0, 40, { hand: "R" }), n(0, 90, { hand: "L" })])).toEqual(["R", "L"]);
  });

  it("answers the same notes with the same reading, without reading them twice", () => {
    expect(handsOf(PART)).toBe(handsOf(PART));
  });
});

describe("stepHandsFor", () => {
  const piano = (notes: NoteEvent[]) => ({ instrument: "piano", notes });

  it("gives a two-handed piano part all three steps", () => {
    expect(stepHandsFor(piano(PART))).toEqual(["R", "L", "BOTH"]);
  });

  it("gives a one-handed part, or a pads part, both hands alone", () => {
    expect(stepHandsFor(piano([n(0, 72), n(1, 74)]))).toEqual(["BOTH"]);
    expect(stepHandsFor({ instrument: "pads", notes: PART })).toEqual(["BOTH"]);
  });

  it("gives an exercise the one way its song file says it is played", () => {
    expect(stepHandsFor({ ...piano(PART), hand: "L" })).toEqual(["L"]);
    expect(stepHandsFor({ ...piano(PART), hand: "R" })).toEqual(["R"]);
    expect(stepHandsFor({ ...piano(PART), hand: "BOTH" })).toEqual(["BOTH"]);
  });

  it("never gives a step with nothing in it to play", () => {
    // All right hand: an exercise for the left would be silence.
    expect(stepHandsFor({ ...piano([n(0, 72), n(1, 74)]), hand: "L" })).toEqual(["BOTH"]);
    // A drum has no hands, whatever a lesson says.
    expect(stepHandsFor({ instrument: "pads", notes: PART, hand: "L" })).toEqual(["BOTH"]);
  });
});

describe("what a step says it plays", () => {
  it("reads chords underneath and single notes on top, with the range", () => {
    expect(handFacts(PART, "L")).toEqual({ kind: "chords", count: 2, low: 41, high: 59 });
    expect(handFacts(PART, "R")).toEqual({ kind: "notes", count: 4, low: 72, high: 81 });
  });

  it("writes the frame's sentences", () => {
    expect(describeStep(PART, "R", "Part C", 0)).toBe("Single notes on top · 4 notes, C5 to A5");
    expect(describeStep(PART, "L", "Part C", 0)).toBe("Chords underneath · 2 chords, F2 to B3");
    expect(describeStep(PART, "BOTH", "Part C", 0)).toBe(
      "Both hands together · passing this completes Part C",
    );
  });

  it("names the range in the part's own key", () => {
    // A left hand from E♭2 up to B♭3: flats in three flats, where a bare MIDI
    // number could only be called D#2 and A#3.
    const left = (time: number, pitch: number) => n(time, pitch, { hand: "L" });
    const right = (time: number, pitch: number) => n(time, pitch, { hand: "R" });
    const part = [left(0, 39), left(0, 46), left(1, 51), left(1, 58), right(0, 72), right(1, 75)];
    expect(describeStep(part, "L", "Part A", -3)).toBe(
      "Chords underneath · 2 chords, Eb2 to Bb3",
    );
    expect(describeStep(part, "R", "Part A", -3)).toBe("Single notes on top · 2 notes, C5 to Eb5");
  });

  it("names a step for a button, and leaves a part with no hands plain", () => {
    expect(stepName("PART C", "L", true)).toBe("PART C · LEFT HAND");
    expect(stepName("PART C", "BOTH", false)).toBe("PART C");
  });
});

describe("a clip that kept its hands apart", () => {
  const raw = (pitch: number, channel: number, track: number, tick = 0): RawMidiNote => ({
    tick,
    pitch,
    velocity: 90,
    channel,
    track,
    durationTicks: 480,
  });

  it("puts the higher of two tracks on the right", () => {
    const hands = statedHands([raw(48, 0, 2), raw(72, 0, 1), raw(52, 0, 2), raw(76, 0, 1)]);
    expect(hands?.get(1 * 16)).toBe("R");
    expect(hands?.get(2 * 16)).toBe("L");
  });

  it("reads two channels on one track the same way", () => {
    const hands = statedHands([raw(72, 0, 0), raw(48, 1, 0)]);
    expect(hands?.get(0)).toBe("R");
    expect(hands?.get(1)).toBe("L");
  });

  it("says nothing about one part, or three", () => {
    expect(statedHands([raw(48, 0, 0), raw(72, 0, 0)])).toBeNull();
    expect(statedHands([raw(48, 0, 0), raw(60, 1, 0), raw(72, 2, 0)])).toBeNull();
  });

  it("writes the hand onto every imported note — even one that crosses over", () => {
    // The left hand reaching up to E5 is still the left hand.
    const parsed: ParsedMidi = {
      ppq: 480,
      bpm: 100,
      beatsPerBar: 4,
      notes: [raw(72, 0, 1, 0), raw(48, 0, 2, 0), raw(76, 0, 2, 480), raw(74, 0, 1, 480)],
    };
    const { lesson } = midiToLesson(parsed, "two hands", { instrument: "piano" });
    const byPitch = Object.fromEntries(lesson.notes.map((x) => [x.pitch, x.hand]));
    expect(byPitch).toEqual({ 72: "R", 74: "R", 48: "L", 76: "L" });
  });
});

describe("the other hand of a one-hand step", () => {
  const lesson: Lesson = {
    id: "part",
    name: "Part",
    instrument: "piano",
    bpm: 60,
    bars: 1,
    beatsPerBar: 4,
    notes: [n(0, 72), n(0, 48), n(1, 74), n(1, 50)],
    source: "builtin",
  };
  // Learning the right hand: the left (48, 50) is accompaniment.
  const accompany = handsOf(lesson.notes).map((h) => h !== "R");
  const targets = lessonTargets(lesson, (p) => p, accompany);
  const timeOf = (_loop: number, beat: number) => beat; // 60 BPM: a beat a second

  it("is marked, and only it", () => {
    expect(targets.filter((t) => t.accompaniment).map((t) => t.lane)).toEqual([48, 50]);
    expect(lessonTargets(lesson, (p) => p).some((t) => t.accompaniment)).toBe(false);
  });

  it("is never missed, never counted, and striking it costs nothing", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    expect(s.hit(72, 0).kind).toBe("hit");
    // Played along with the left hand: not a mistake.
    expect(s.hit(48, 0.01).kind).toBe("along");
    s.sweepMisses(10);
    // Only the right hand's 74 is missed; the left hand never resolves.
    expect(s.tally.miss).toBe(1);
    expect(s.wrongCount).toBe(0);
    expect(s.accuracy).toBeCloseTo(0.5, 9);
    expect(s.laneStats().map((l) => l.lane).sort()).toEqual([72, 74]);
  });

  it("still charges a strike on its pitch that lands nowhere near it", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    expect(s.hit(48, 2.5).kind).toBe("wrong");
  });

  it("is greyed in every mode, judged or not", () => {
    for (const theme of ["dark", "light"] as const) {
      for (const colourMode of ["all", "results", "mono"] as const) {
        const f = { palette: PALETTE[theme], instrument: "piano" as const, countIn: false, colourMode };
        expect(noteInk(f, { resolved: false, rating: null, accompaniment: true }, 2)).toBe(
          PALETTE[theme].otherHand,
        );
      }
    }
  });
});

describe("the staves a lesson is written on", () => {
  // The Lavoe transcription's own case: the left hand plays F4 in the intro,
  // the right hand plays the same F4 in section C, and the printed score puts
  // one on each staff. No line between the hands can do that; the hand can.
  const LAVOE: NoteEvent[] = [
    // Intro: left hand G3 C4 E♭4 and F4 under the right hand's chords.
    n(0, 55, { hand: "L" }), n(0, 60, { hand: "L" }), n(0, 63, { hand: "L" }),
    n(0, 72, { hand: "R" }), n(0, 75, { hand: "R" }),
    n(1, 65, { hand: "L" }), n(1, 82, { hand: "R" }),
    // Section C: the right hand's F4 A♭4 over the left hand's F3.
    n(4, 53, { hand: "L" }), n(4, 65, { hand: "R" }), n(4, 68, { hand: "R" }),
  ];

  it("gives two hands a grand staff, whatever their range", () => {
    // Both hands inside the treble staff's reach — still two staves, because
    // it is written for two hands.
    expect(staffPlan([n(0, 64, { hand: "L" }), n(0, 72, { hand: "R" })]).clefs).toEqual([
      "treble",
      "bass",
    ]);
    expect(staffPlan(LAVOE).clefs).toEqual(["treble", "bass"]);
    expect(staffPlan(PART).clefs).toEqual(["treble", "bass"]);
  });

  it("writes a note on its hand's staff, wherever the hand reaches", () => {
    const plan = staffPlan(LAVOE);
    expect(staffOf(plan, "L", 65)).toBe(1); // the left hand's F4
    expect(staffOf(plan, "R", 65)).toBe(0); // the right hand's
    expect(staffOf(plan, "L", 63)).toBe(1); // E♭4, with its chord
  });

  it("places a strike with no hand half way between where the hands play", () => {
    // Left hand around C4, right hand around E♭5: a stray D4 belongs with the
    // left hand's chord, a stray A4 with the right's.
    const plan = staffPlan(LAVOE);
    expect(staffOf(plan, undefined, 62)).toBe(1);
    expect(staffOf(plan, undefined, 69)).toBe(0);
  });

  it("gives one hand one staff, in the clef that needs fewer ledger lines", () => {
    // A melody that dips under middle C keeps the treble staff and a ledger
    // or two; splitting one line across two staves reads far worse.
    expect(staffPlan(run([64, 62, 60, 57, 60, 64, 67, 64])).clefs).toEqual(["treble"]);
    // A bass line gets the bass clef, not a ladder under the treble staff.
    expect(staffPlan(run([36, 43, 48, 43])).clefs).toEqual(["bass"]);
    // Triads around middle C: F3 is three ledgers under the treble staff and
    // on the bass staff's fourth line.
    expect(staffPlan(run([[53, 57, 60], [52, 55, 59]])).clefs).toEqual(["bass"]);
    // Music living entirely above the staff keeps its ledgers: a bass clef
    // underneath would have nothing on it.
    expect(staffPlan(run([84, 88, 91])).clefs).toEqual(["treble"]);
  });

  it("does not open a staff for a hand that only visits", () => {
    // The imported Ave Maria: one hand's arpeggio for bar after bar, and a
    // low C held under its last one. That takes a second hand, and a staff of
    // its own for it would be sixty bars of rests over one note.
    const melody = Array.from({ length: 64 }, (_, i) =>
      n(i, 72 + (i % 5), { duration: 1, hand: "R" }),
    );
    const held = n(60, 60, { duration: 4, hand: "L" });
    expect(staffPlan([...melody, held]).clefs).toEqual(["treble"]);
    // Written where the other hand already is, on that staff.
    expect(staffOf(staffPlan([...melody, held]), "L", 60)).toBe(0);
  });

  it("gives the visitor a staff once it stays, or strays", () => {
    const melody = Array.from({ length: 64 }, (_, i) =>
      n(i, 72 + (i % 5), { duration: 1, hand: "R" }),
    );
    // An eighth of the piece is no longer a visit.
    const staying = [0, 1].map((k) => n(56 + k * 4, 60, { duration: 4, hand: "L" }));
    expect(staffPlan([...melody, ...staying]).clefs).toEqual(["treble", "bass"]);
    // And a note far under the staff is not written on it however brief: C2
    // would hang eight ledger lines down.
    const low = n(60, 36, { duration: 4, hand: "L" });
    expect(staffPlan([...melody, low]).clefs).toEqual(["treble", "bass"]);
  });

  it("puts everything on the one staff when there is only one", () => {
    const plan = staffPlan(run([64, 62, 60]));
    expect(staffOf(plan, "L", 40)).toBe(0);
    expect(staffOf(plan, undefined, 40)).toBe(0);
  });

  it("gives an empty lesson a treble staff", () => {
    expect(staffPlan([]).clefs).toEqual(["treble"]);
  });
});
