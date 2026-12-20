import { describe, expect, it } from "vitest";
import {
  SONG_FORMAT,
  SONG_VERSION,
  fromBase64,
  octaveDoublings,
  readSongFile,
  songLessons,
  toBase64,
  type OptionalNote,
  type SongFile,
  type SongSection,
} from "../src/engine/song-file";
import { midiToLesson, parseMidiFile } from "../src/engine/midi-file";
import { stepHandsFor } from "../src/engine/hands";
import { gridFor, momentsOf } from "../src/engine/quantize";
import { lessonTargets } from "../src/engine/scoring";
import { lessonKey } from "../src/engine/lesson-edit";
import { isUsableLesson } from "../src/engine/library";
import { usableCourses } from "../src/engine/course";
import type { Lesson } from "../src/engine/types";

/**
 * A song file is one MIDI and the sections it is learned in. These pin how a
 * file is read, and that every section is the MIDI's own notes for the bars
 * it names — never a copy. The fixture is written out by hand: the song the
 * format was made for is someone's transcription and stays out of the
 * repository.
 */

// ---- a minimal Standard MIDI File, as the importer's own tests write one ----

function vlq(n: number): number[] {
  const out = [n & 0x7f];
  n = Math.floor(n / 128);
  while (n > 0) {
    out.unshift((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  return out;
}

const PPQ = 480;

/** Notes as [beat, pitch, length in beats, channel]. */
type Spec = [number, number, number, number];

function smf(notes: Spec[], tempoUs = 500000): Uint8Array {
  const events: { tick: number; order: number; bytes: number[] }[] = [
    { tick: 0, order: 0, bytes: [0xff, 0x51, 0x03, (tempoUs >> 16) & 0xff, (tempoUs >> 8) & 0xff, tempoUs & 0xff] },
    { tick: 0, order: 1, bytes: [0xff, 0x58, 0x04, 4, 2, 24, 8] },
  ];
  let order = 2;
  for (const [beat, pitch, len, ch] of notes) {
    const tick = Math.round(beat * PPQ);
    events.push({ tick, order: order++, bytes: [0x90 | ch, pitch, 100] });
    events.push({ tick: tick + Math.round(len * PPQ), order: order++, bytes: [0x80 | ch, pitch, 0] });
  }
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const track: number[] = [];
  let last = 0;
  for (const e of events) {
    track.push(...vlq(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  track.push(0x00, 0xff, 0x2f, 0x00);
  const len = track.length;
  return new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (PPQ >> 8) & 0xff, PPQ & 0xff,
    0x4d, 0x54, 0x72, 0x6b, (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff,
    ...track,
  ]);
}

/**
 * Two bars of a montuno-shaped figure, after two empty bars — so the file's
 * bar 3 is the first with music, as a clip exported with a lead-in has. The
 * right hand (channel 1) doubles its line at the octave over single notes;
 * the left (channel 2) holds a triad on beats one and three. A minor bar,
 * then its dominant.
 */
const RH = 0;
const LH = 1;
const FIGURE: Spec[] = [
  // File bar 3, beats 8–11: C minor.
  [8, 63, 0.5, RH], [8, 75, 0.5, RH], [8.5, 72, 0.5, RH],
  [9.5, 63, 0.5, RH], [9.5, 75, 0.5, RH], [10, 67, 0.5, RH],
  [8, 48, 1, LH], [8, 51, 1, LH], [8, 55, 1, LH],
  [10, 48, 1, LH], [10, 51, 1, LH], [10, 55, 1, LH],
  // File bar 4, beats 12–15: G.
  [12, 62, 0.5, RH], [12, 74, 0.5, RH], [12.5, 71, 0.5, RH],
  [13.5, 62, 0.5, RH], [13.5, 74, 0.5, RH], [14, 67, 0.5, RH],
  [12, 43, 1, LH], [12, 47, 1, LH], [12, 50, 1, LH],
  [14, 43, 1, LH], [14, 47, 1, LH], [14, 50, 1, LH],
];
const MIDI = smf(FIGURE);

const file = (over: Partial<SongFile> = {}): SongFile => ({
  name: "Montuno",
  midi: MIDI,
  sections: [{ name: "Minor bar", bars: [3, 3] }, { name: "Whole" }],
  ...over,
});
const ids = (i: number) => `s${i}`;
const build = (over: Partial<SongFile> = {}) => songLessons(file(over), ids);
const pitches = (l: Lesson) => l.notes.map((n) => n.pitch).sort((a, b) => a - b);

// ------------------------------------------------------------------ base64

describe("base64", () => {
  const bytes = (s: string) => new TextEncoder().encode(s);

  it("writes the standard alphabet, padded", () => {
    expect(toBase64(bytes("Man"))).toBe("TWFu");
    expect(toBase64(bytes("Ma"))).toBe("TWE=");
    expect(toBase64(bytes("M"))).toBe("TQ==");
  });

  it("reads back what it wrote, a MIDI included", () => {
    expect(fromBase64(toBase64(MIDI))).toEqual(MIDI);
    expect(new TextDecoder().decode(fromBase64("TWE=")!)).toBe("Ma");
  });

  it("allows the line breaks an editor may add", () => {
    expect(new TextDecoder().decode(fromBase64("TW\n Fu\r\n")!)).toBe("Man");
  });

  it("says null for text that is not base64", () => {
    expect(fromBase64("TW*u")).toBeNull();
    expect(fromBase64("TWFuT")).toBeNull();
  });
});

// ----------------------------------------------------------------- reading

describe("readSongFile", () => {
  const json = (over: Record<string, unknown> = {}) =>
    JSON.stringify({
      format: SONG_FORMAT,
      version: SONG_VERSION,
      name: "Montuno",
      midi: toBase64(MIDI),
      sections: [
        { name: "Minor bar, left hand", bars: [3, 3], hand: "L", bpm: 80, repeats: 16 },
        { name: "Minor bar, no octaves", bars: [3, 3], hand: "R", octaves: false },
        { name: "Whole" },
      ],
      ...over,
    });
  const fails = (over: Record<string, unknown>) => () => readSongFile(json(over));

  it("reads a well-formed file", () => {
    const f = readSongFile(json({ hint: "Two bars", bpm: 100, key: -3 }));
    expect(f).toMatchObject({ name: "Montuno", hint: "Two bars", bpm: 100, key: -3 });
    expect(f.midi).toEqual(MIDI);
    expect(f.sections).toEqual([
      { name: "Minor bar, left hand", bars: [3, 3], hand: "L", bpm: 80, repeats: 16 },
      { name: "Minor bar, no octaves", bars: [3, 3], hand: "R", octaves: false },
      { name: "Whole" },
    ]);
  });

  it("says when it is not a song file at all", () => {
    expect(() => readSongFile("MThd")).toThrow(/not JSON/);
    expect(() => readSongFile("[]")).toThrow(/not a song file/);
    expect(fails({ format: "something-else" })).toThrow(/melodable-song/);
  });

  it("refuses a version it does not know, and says which way", () => {
    expect(fails({ version: SONG_VERSION + 1 })).toThrow(/newer Melodable/);
    expect(fails({ version: "1" })).toThrow(/no version/);
  });

  it("checks the song's own fields", () => {
    expect(fails({ name: "  " })).toThrow(/no name/);
    expect(fails({ midi: "not base64!" })).toThrow(/MIDI/);
    expect(fails({ midi: "" })).toThrow(/MIDI/);
    expect(fails({ bpm: 999 })).toThrow(/tempo/);
    expect(fails({ key: 9 })).toThrow(/key/);
    expect(fails({ sections: [{ name: "Only" }] })).toThrow(/two sections/);
  });

  it("names the section at fault", () => {
    const one = (s: Record<string, unknown>) => fails({ sections: [{ name: "Intro" }, s] });
    expect(one({})).toThrow(/^Section 2 has no name/);
    expect(one({ name: "Coro", bars: [0, 4] })).toThrow(/^Section 2 \("Coro"\): "bars"/);
    expect(one({ name: "Coro", bars: [5, 4] })).toThrow(/"bars"/);
    expect(one({ name: "Coro", bars: [5] })).toThrow(/"bars"/);
    expect(one({ name: "Coro", hand: "left" })).toThrow(/"hand"/);
    expect(one({ name: "Coro", octaves: "no" })).toThrow(/"octaves"/);
    expect(one({ name: "Coro", optional: "no" })).toThrow(/"optional"/);
    expect(one({ name: "Coro", bpm: 20 })).toThrow(/tempo/);
    expect(one({ name: "Coro", repeats: 0 })).toThrow(/"repeats"/);
    expect(one({ name: "Coro", repeats: 65 })).toThrow(/"repeats"/);
  });

  it("reads the notes a section may leave out, and names the entry at fault", () => {
    const listed = [{ bar: 20, beat: 1.75, pitch: 60, hand: "L" }, { bar: 21, beat: 1, pitch: 61 }];
    const f = readSongFile(
      json({ optional: listed, sections: [{ name: "Plain", bars: [3, 3], optional: false }, { name: "Whole" }] }),
    );
    expect(f.optional).toEqual(listed);
    expect(f.sections[0].optional).toBe(false);
    expect(readSongFile(json()).optional).toBeUndefined();
    expect(fails({ optional: { bar: 20 } })).toThrow(/list of notes/);
    expect(fails({ optional: [7] })).toThrow(/^Optional note 1 is not a note/);
    expect(fails({ optional: [{ bar: 0, beat: 1, pitch: 60 }] })).toThrow(/^Optional note 1: "bar"/);
    expect(fails({ optional: [listed[0], { bar: 2, beat: 0.5, pitch: 60 }] })).toThrow(/^Optional note 2: "beat"/);
    expect(fails({ optional: [{ bar: 2, beat: 1, pitch: 128 }] })).toThrow(/"pitch"/);
    expect(fails({ optional: [{ bar: 2, beat: 1, pitch: 60, hand: "BOTH" }] })).toThrow(/"hand"/);
  });
});

// ------------------------------------------------------------ the sections

describe("songLessons", () => {
  it("counts bars the way the file numbers them, lead-in included", () => {
    const { analysis } = midiToLesson(parseMidiFile(MIDI.slice().buffer), "x");
    expect(analysis.leadBars).toBe(2);
    const [minor, dominant] = build({
      sections: [{ name: "i", bars: [3, 3] }, { name: "V", bars: [4, 4] }],
    }).lessons;
    expect(minor.bars).toBe(1);
    expect(pitches(minor)).toEqual([48, 51, 55, 48, 51, 55, 63, 63, 67, 72, 75, 75].sort((a, b) => a - b));
    expect(pitches(dominant)).toEqual([43, 43, 47, 47, 50, 50, 62, 62, 67, 71, 74, 74]);
    // Each starts its own run at beat 0.
    expect(Math.min(...dominant.notes.map((n) => n.time))).toBe(0);
  });

  it("takes the whole of the music for a section with no bars, as an import of the file would", () => {
    const whole = build().lessons[1];
    const imported = midiToLesson(parseMidiFile(MIDI.slice().buffer), "x").lesson;
    expect(whole.bars).toBe(2);
    expect(whole.notes.map((n) => [n.time, n.pitch, n.duration])).toEqual(
      imported.notes.map((n) => [n.time, n.pitch, n.duration]),
    );
    expect(whole.hint).toBe("The whole song");
  });

  it("gives every note the hand the whole file is played with", () => {
    const { lessons } = build({ sections: [{ name: "i", bars: [3, 3], hand: "L" }, { name: "Whole" }] });
    const [lh] = lessons;
    expect(lh.hand).toBe("L");
    expect(lh.notes.filter((n) => n.hand === "L").map((n) => n.pitch)).toEqual([48, 51, 55, 48, 51, 55]);
    expect(lh.notes.every((n) => n.hand === "L" || n.pitch >= 63)).toBe(true);
    // One step, that hand — the other is played back, not dropped.
    expect(stepHandsFor(lh)).toEqual(["L"]);
    expect(lh.notes).toHaveLength(12);
    // A section that says nothing about hands is learned R, L, then both.
    expect(lessons[1].hand).toBeUndefined();
    expect(stepHandsFor(lessons[1])).toEqual(["R", "L", "BOTH"]);
  });

  it("leaves out the octave above, in the hand that is played, when asked", () => {
    const { lessons } = build({
      sections: [
        { name: "RH plain", bars: [3, 3], hand: "R", octaves: false },
        { name: "Both plain", bars: [3, 4], hand: "BOTH", octaves: false },
        { name: "LH", bars: [3, 3], hand: "L", octaves: false },
      ],
    });
    const [rh, both, lh] = lessons;
    // E♭4 and E♭5 struck together keep E♭4; the left hand is untouched.
    expect(pitches(rh)).toEqual([48, 48, 51, 51, 55, 55, 63, 63, 67, 72]);
    expect(rh.hint).toBe("Bar 3 · right hand · without octaves");
    expect(pitches(both).filter((p) => p >= 62)).toEqual([62, 62, 63, 63, 67, 67, 71, 72]);
    // The hand not played is played back as written, octaves and all.
    expect(pitches(lh)).toEqual(pitches(build().lessons[0]));
  });

  it("finds an octave doubling only between notes of one hand struck together", () => {
    const notes = [
      { time: 0, pitch: 60 },
      { time: 0, pitch: 72 },
      { time: 0, pitch: 84 },
      { time: 0, pitch: 67 },
      { time: 1, pitch: 72 }, // an octave above the C before it, but later
      { time: 0, pitch: 48 }, // the other hand's C
    ];
    const hands = ["R", "R", "R", "R", "R", "L"] as const;
    expect(octaveDoublings(notes, hands, new Set(["R"]))).toEqual([false, true, true, false, false, false]);
    expect(octaveDoublings(notes, hands, new Set(["L"]))).toEqual([false, false, false, false, false, false]);
  });

  it("sets a tempo by the section, else the file, else the MIDI", () => {
    const sections = [{ name: "a", bars: [3, 3] as [number, number], bpm: 80 }, { name: "b" }];
    expect(build({ sections }).lessons.map((l) => l.bpm)).toEqual([80, 120]);
    expect(build({ sections, bpm: 100 }).lessons.map((l) => l.bpm)).toEqual([80, 100]);
  });

  it("plays a section the times it asks, and derives it otherwise", () => {
    const { lessons } = build({ sections: [{ name: "a", bars: [3, 3], repeats: 16 }, { name: "b" }] });
    expect(lessons[0].repeats).toBe(16);
    expect(lessons[1].repeats).toBeUndefined();
  });

  it("sets every section in one key: the file's, else the whole MIDI's", () => {
    const sections = [{ name: "i", bars: [3, 3] as [number, number] }, { name: "V", bars: [4, 4] as [number, number] }];
    expect(build({ sections, key: -3 }).lessons.map((l) => l.key)).toEqual([-3, -3]);
    const whole = lessonKey(midiToLesson(parseMidiFile(MIDI.slice().buffer), "x").lesson);
    expect(build({ sections }).lessons.map((l) => l.key)).toEqual([whole, whole]);
  });

  it("names each lesson for its song and section, and keeps the names for the song", () => {
    const b = build({ hint: "Two bars", sections: [{ name: "Minor bar", bars: [3, 3], hint: "Mine" }, { name: "Whole" }] });
    expect(b.name).toBe("Montuno");
    expect(b.hint).toBe("Two bars");
    expect(b.names).toEqual(["Minor bar", "Whole"]);
    expect(b.lessons.map((l) => [l.id, l.name, l.hint])).toEqual([
      ["s0", "Montuno · Minor bar", "Mine"],
      ["s1", "Montuno · Whole", "The whole song"],
    ]);
    expect(b.lessons.every((l) => l.source === "midi-import")).toBe(true);
  });

  it("makes lessons and a song that survive being saved and read back", () => {
    const b = build({
      sections: [
        { name: "LH", bars: [3, 3], hand: "L", bpm: 80 },
        { name: "RH plain", bars: [3, 4], hand: "R", octaves: false },
        { name: "Whole" },
      ],
    });
    const saved = JSON.parse(JSON.stringify(b.lessons));
    expect(saved.every(isUsableLesson)).toBe(true);
    const song = { id: "c1", name: b.name, lessonIds: b.lessons.map((l) => l.id), names: b.names };
    expect(usableCourses([song], song.lessonIds)).toEqual([song]);
  });

  it("puts a downbeat struck a hair early in the bar it was aimed at", () => {
    // The G bar's left-hand chord, struck 0.02 beats before its bar line.
    const early = FIGURE.map(([b, p, l, c]): Spec => (b === 12 && c === LH ? [11.98, p, l, c] : [b, p, l, c]));
    const b = songLessons(file({ midi: smf(early), sections: [{ name: "i", bars: [3, 3] }, { name: "V", bars: [4, 4] }] }), ids);
    expect(pitches(b.lessons[0])).not.toContain(43);
    expect(b.lessons[1].notes.filter((n) => n.pitch === 43).map((n) => n.time)).toEqual([0, 2]);
  });

  it("says what is wrong with a section, by name", () => {
    expect(() => build({ sections: [{ name: "Too far", bars: [4, 5] }, { name: "Whole" }] })).toThrow(
      'Section 1 ("Too far") ends at bar 5, but the MIDI has 4 bars.',
    );
    expect(() => build({ sections: [{ name: "Lead-in", bars: [1, 2] }, { name: "Whole" }] })).toThrow(
      'Section 1 ("Lead-in") has no notes in bars 1–2.',
    );
    expect(() => songLessons(file({ midi: new Uint8Array([1, 2, 3]) }), ids)).toThrow(/could not be read/);
  });

  it("puts every section on the grid its whole file is read on", () => {
    // A played clip: a bar of quavers struck a little late, then a bar on the
    // beat with one offbeat. Read alone, the second bar is crotchets.
    const late = 0.06;
    const played: Spec[] = [
      ...[0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((b): Spec => [8 + b + late, 72, 0.4, RH]),
      ...[0, 1, 2, 3].map((b): Spec => [12 + b + late, 60, 0.9, RH]),
      [14.5 + late, 67, 0.4, RH],
    ];
    const [quavers, sparse] = songLessons(
      file({ midi: smf(played), sections: [{ name: "Quavers", bars: [3, 3] }, { name: "Sparse", bars: [4, 4] }] }),
      ids,
    ).lessons;
    expect(gridFor(momentsOf(sparse.notes))).toBe(1);
    expect([quavers.grid, sparse.grid]).toEqual([0.5, 0.5]);
    // So its offbeat stays an offbeat, as it is in the whole song.
    expect(lessonTargets(sparse, (p) => p).map((t) => t.beat)).toEqual([0, 1, 2, 2.5, 3]);
  });

  describe("optional notes", () => {
    // The minor bar's first left-hand chord shortened to make room for a
    // passing C♯ on the last sixteenth of beat one, and a D with nothing
    // ending where it starts on the last quaver of the bar.
    const PASSING: Spec[] = [
      ...FIGURE.filter(([beat, , , ch]) => !(ch === LH && beat === 8)),
      [8, 48, 0.75, LH], [8, 51, 0.75, LH], [8, 55, 0.75, LH],
      [8.75, 49, 0.25, LH],
      [11.5, 50, 0.5, LH],
    ];
    const LISTED: OptionalNote[] = [
      { bar: 3, beat: 1.75, pitch: 49, hand: "L" },
      { bar: 3, beat: 4.5, pitch: 50 },
    ];
    const passing = (sections: SongSection[], optional: OptionalNote[] = LISTED) =>
      songLessons({ name: "Montuno", midi: smf(PASSING), sections, optional }, ids).lessons;
    const left = (l: Lesson) =>
      l.notes
        .filter((n) => n.hand === "L")
        .map((n) => [n.time, n.pitch, n.duration])
        .sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);

    it("leaves them out when a section asks, and the chord before runs on through", () => {
      const [plain, full] = passing([
        { name: "LH plain", bars: [3, 3], hand: "L", optional: false },
        { name: "LH", bars: [3, 3], hand: "L" },
      ]);
      // The passing note's sixteenth goes to the chord, which is a crotchet
      // again; the D, with nothing ending where it starts, leaves a rest.
      expect(left(plain)).toEqual([
        [0, 48, 1], [0, 51, 1], [0, 55, 1],
        [2, 48, 1], [2, 51, 1], [2, 55, 1],
      ]);
      expect(plain.hint).toBe("Bar 3 · left hand · without optional notes");
      // Kept unless a section says otherwise, as the MIDI has them.
      expect(left(full)).toEqual([
        [0, 48, 0.75], [0, 51, 0.75], [0, 55, 0.75], [0.75, 49, 0.25],
        [2, 48, 1], [2, 51, 1], [2, 55, 1], [3.5, 50, 0.5],
      ]);
      expect(full.hint).toBe("Bar 3 · left hand");
      // The other hand is untouched either way.
      expect(plain.notes.filter((n) => n.hand === "R")).toEqual(full.notes.filter((n) => n.hand === "R"));
    });

    it("says nothing was left out where a section's bars hold none", () => {
      const [dominant] = passing([{ name: "V plain", bars: [4, 4], optional: false }, { name: "Whole" }]);
      expect(dominant.hint).toBe("Bar 4");
      expect(dominant.notes).toHaveLength(12);
    });

    it("refuses a listed note the MIDI does not have, so a typo says so", () => {
      const sections: SongSection[] = [{ name: "i", bars: [3, 3] }, { name: "Whole" }];
      expect(() => passing(sections, [{ bar: 3, beat: 2, pitch: 49 }])).toThrow(
        "Optional note 1 (bar 3, beat 2, C#3) is not in the MIDI.",
      );
      expect(() => passing(sections, [LISTED[0], { bar: 3, beat: 1.75, pitch: 49, hand: "R" }])).toThrow(
        /^Optional note 2 .* is not in the MIDI/,
      );
      expect(() => passing(sections, [{ bar: 3, beat: 5, pitch: 49 }])).toThrow(/past the end of a 4-beat bar/);
    });
  });

  it("refuses a hand that has nothing to play, and hands for a drum part", () => {
    const melody = smf([[0, 72, 1, 0], [1, 74, 1, 0], [2, 76, 1, 0], [3, 77, 1, 0]]);
    expect(() =>
      songLessons(file({ midi: melody, sections: [{ name: "Low", bars: [1, 1], hand: "L" }, { name: "All" }] }), ids),
    ).toThrow('Section 1 ("Low") has nothing for the left hand in bar 1.');
    const kit = smf([[0, 36, 0.25, 9], [1, 38, 0.25, 9], [2, 36, 0.25, 9], [3, 38, 0.25, 9]]);
    expect(() =>
      songLessons(file({ midi: kit, sections: [{ name: "Kick", hand: "R" }, { name: "All" }] }), ids),
    ).toThrow(/drums/);
  });
});
