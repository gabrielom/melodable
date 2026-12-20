import { describe, expect, it } from "vitest";
import {
  isUsableLesson,
  usableChordOverrides,
  usableHistory,
  usableImports,
} from "@/engine/library";
import type { Lesson } from "@/engine/types";

const clip = (over: Partial<Lesson> = {}): Lesson => ({
  id: "imp-1",
  name: "Bounced clip",
  instrument: "pads",
  bpm: 96,
  bars: 2,
  beatsPerBar: 4,
  notes: [{ time: 0, pitch: 36 }],
  source: "midi-import",
  ...over,
});

describe("isUsableLesson", () => {
  it("takes a well-formed clip", () => {
    expect(isUsableLesson(clip())).toBe(true);
  });

  it("rejects what isn't an object at all", () => {
    for (const junk of [null, undefined, 7, "lesson", []]) {
      expect(isUsableLesson(junk)).toBe(false);
    }
  });

  it("rejects a lesson with nothing to play", () => {
    expect(isUsableLesson(clip({ notes: [] }))).toBe(false);
  });

  it("rejects a bar count the transport could not loop on", () => {
    expect(isUsableLesson(clip({ bars: 0 }))).toBe(false);
    expect(isUsableLesson(clip({ bars: 1.5 }))).toBe(false);
    expect(isUsableLesson(clip({ beatsPerBar: 0 }))).toBe(false);
  });

  it("rejects a tempo that would divide by zero downstream", () => {
    expect(isUsableLesson(clip({ bpm: 0 }))).toBe(false);
    expect(isUsableLesson(clip({ bpm: Number.NaN }))).toBe(false);
  });

  it("rejects an unknown instrument", () => {
    expect(isUsableLesson(clip({ instrument: "guitar" as Lesson["instrument"] }))).toBe(false);
  });

  it("takes the hand a song file's exercise is for, and nothing else in its place", () => {
    expect(isUsableLesson(clip({ hand: "L" }))).toBe(true);
    expect(isUsableLesson(clip({ hand: "BOTH" }))).toBe(true);
    expect(isUsableLesson(clip({ hand: null as never }))).toBe(true);
    expect(isUsableLesson(clip({ hand: "left" as never }))).toBe(false);
  });

  it("takes the grid a song file's section was put on, and only a grid the quantizer has", () => {
    expect(isUsableLesson(clip({ grid: 0.5 }))).toBe(true);
    expect(isUsableLesson(clip({ grid: 1 / 3 }))).toBe(true);
    expect(isUsableLesson(clip({ grid: null as never }))).toBe(true);
    expect(isUsableLesson(clip({ grid: 0.3 }))).toBe(false);
    expect(isUsableLesson(clip({ grid: 0 }))).toBe(false);
    expect(isUsableLesson(clip({ grid: "1/8" as never }))).toBe(false);
  });

  it("rejects a note off the MIDI range, or with no time", () => {
    expect(isUsableLesson(clip({ notes: [{ time: 0, pitch: 200 }] }))).toBe(false);
    expect(isUsableLesson(clip({ notes: [{ pitch: 36 } as never] }))).toBe(false);
    expect(isUsableLesson(clip({ notes: [{ time: Number.NaN, pitch: 36 }] }))).toBe(false);
  });

  it("takes a note with a duration, since holds are ordinary now", () => {
    expect(isUsableLesson(clip({ notes: [{ time: 0, pitch: 60, duration: 2 }] }))).toBe(true);
  });

  it("rejects a note before the pattern's first beat", () => {
    expect(isUsableLesson(clip({ notes: [{ time: -0.5, pitch: 36 }] }))).toBe(false);
  });

  it("rejects a length that is not one, and takes JSON's null for none", () => {
    const withLength = (duration: unknown) =>
      clip({ notes: [{ time: 0, pitch: 60, duration } as never] });
    expect(isUsableLesson(withLength(Number.NaN))).toBe(false);
    expect(isUsableLesson(withLength(-1))).toBe(false);
    expect(isUsableLesson(withLength("2"))).toBe(false);
    // What `JSON.stringify` writes for a length that was not a number; every
    // reader takes it for no length at all.
    expect(isUsableLesson(withLength(null))).toBe(true);
    expect(isUsableLesson(withLength(0))).toBe(true);
  });
});

describe("usableImports", () => {
  it("has nothing to say about a store that holds nothing", () => {
    expect(usableImports(undefined, [])).toEqual([]);
    expect(usableImports("corrupt", [])).toEqual([]);
  });

  it("keeps the stored order", () => {
    const a = clip({ id: "a" });
    const b = clip({ id: "b" });
    expect(usableImports([a, b], []).map((l) => l.id)).toEqual(["a", "b"]);
  });

  it("drops the malformed and keeps the rest", () => {
    const good = clip({ id: "good" });
    expect(usableImports([{ id: "bad" }, good, null], []).map((l) => l.id)).toEqual(["good"]);
  });

  it("never shadows a lesson the library already has", () => {
    const dupe = clip({ id: "four-on-the-floor" });
    expect(usableImports([dupe], ["four-on-the-floor"])).toEqual([]);
  });

  it("collapses a duplicate inside the stored list itself", () => {
    const first = clip({ id: "x", name: "first" });
    const second = clip({ id: "x", name: "second" });
    const out = usableImports([first, second], []);
    expect(out.map((l) => l.name)).toEqual(["first"]);
  });
});

describe("usableHistory", () => {
  it("takes a history as it was written", () => {
    const saved = { "builtin-backbeat": [0.4, 0.62, 1], "import-1#R": [0.9] };
    expect(usableHistory(saved, 28)).toEqual(saved);
  });

  it("has nothing to say about a store that holds nothing, or something else", () => {
    for (const junk of [undefined, null, "corrupt", 7, [0.5]]) {
      expect(usableHistory(junk, 28)).toEqual({});
    }
  });

  it("drops what is not an accuracy, so a best is never NaN", () => {
    const got = usableHistory({ a: [0.5, null, "0.7", Number.NaN, 1.4, -0.1, 0.8], b: "x" }, 28);
    expect(got).toEqual({ a: [0.5, 0.8] });
    expect(Math.max(...got.a)).toBe(0.8);
  });

  it("leaves out a lesson with no run left, like one never played", () => {
    expect(usableHistory({ a: [], b: [null] }, 28)).toEqual({});
  });

  it("keeps no more than is drawn, the newest", () => {
    const many = Array.from({ length: 40 }, (_, i) => i / 40);
    expect(usableHistory({ a: many }, 28).a).toEqual(many.slice(-28));
  });
});

describe("usableChordOverrides", () => {
  it("takes the chords named by hand as they were written", () => {
    // JSON has no number keys: the bar comes back as a string and is a bar still.
    const saved = JSON.parse(JSON.stringify({ "import-1": { 0: 5, 3: 6 } }));
    expect(usableChordOverrides(saved)).toEqual({ "import-1": { 0: 5, 3: 6 } });
  });

  it("drops a degree that is not one of the seven, and a bar that is not a bar", () => {
    const got = usableChordOverrides({
      a: { 0: 8, 1: 0, 2: 2.5, 3: "5", 4: 4, "-1": 3, x: 3, 1.5: 3 },
    });
    expect(got).toEqual({ a: { 4: 4 } });
  });

  it("leaves out a lesson with nothing named, and anything that is not a map", () => {
    expect(usableChordOverrides({ a: {}, b: { 0: 9 }, c: [1, 2], d: null })).toEqual({});
    for (const junk of [undefined, null, "corrupt", [], 3]) {
      expect(usableChordOverrides(junk)).toEqual({});
    }
  });
});
