import { describe, expect, it } from "vitest";
import { BUILTIN_SONGS, slug } from "../src/data/songs";
import { BUILTIN_LESSONS } from "../src/data/lessons";
import { songState } from "../src/engine/course";
import { handsOf, staffPlan, stepHandsFor } from "../src/engine/hands";
import { lessonKey } from "../src/engine/lesson-edit";
import { isUsableLesson } from "../src/engine/library";
import { sheetPxPerBeat } from "../src/engine/notation";
import { buildScore } from "../src/engine/score";
import { lessonTargets } from "../src/engine/scoring";
import { wasPlayed } from "../src/engine/quantize";
import { TEMPO_MAX, TEMPO_MIN, type Lesson } from "../src/engine/types";

/**
 * The songs that ship with the app, read from their song files the way the
 * app reads them at launch. These pin the material itself: what each step
 * plays is checked against the counts the transcription's own handoff
 * expects (`checks/expected.csv` and its README), every passing note played.
 */

const [practice, performance] = BUILTIN_SONGS;
const handOf = (l: Lesson) => l.hand ?? "BOTH";
const played = (l: Lesson) => l.notes.filter((n) => handOf(l) === "BOTH" || n.hand === handOf(l)).length;
/** A step written out as the app writes it. */
const scoreOf = (l: Lesson) => {
  const hands = handsOf(l.notes);
  return buildScore(lessonTargets(l, (p) => p, undefined, hands), {
    beatsPerBar: l.beatsPerBar,
    loopBeats: l.bars * l.beatsPerBar,
    keyFifths: lessonKey(l),
    staves: staffPlan(l.notes, hands),
    played: wasPlayed(l),
  });
};
/** The pixels a beat of a step is drawn at on the sheet, wherever the roll would draw fewer. */
const sheetZoom = (l: Lesson) => sheetPxPerBeat(scoreOf(l).gap, 0);

describe("the songs that ship with the app", () => {
  it("are El Día de Mi Suerte, practice then performance, each in 19 steps", () => {
    expect(BUILTIN_SONGS.map((s) => s.course.name)).toEqual([
      "El Día de Mi Suerte practice",
      "El Día de Mi Suerte performance",
    ]);
    for (const s of BUILTIN_SONGS) {
      expect(s.course.lessonIds).toEqual(s.lessons.map((l) => l.id));
      expect(s.course.names).toHaveLength(19);
      expect(s.course.hint).toBeTruthy();
    }
    expect(practice.course.names!.slice(0, 4)).toEqual([
      "Cm left hand",
      "Cm right hand without octaves",
      "Cm right hand with octaves",
      "Cm both hands",
    ]);
    expect(practice.course.names![18]).toBe("Complete song at 198");
  });

  it("keeps every step under an id made of its song's and its own names", () => {
    // History and passes are kept under these, so they must not move when
    // the plan around a step changes.
    expect(slug("El Día de Mi Suerte practice")).toBe("el-dia-de-mi-suerte-practice");
    expect(slug("Cm right hand without octaves")).toBe("cm-right-hand-without-octaves");
    for (const s of BUILTIN_SONGS) {
      s.lessons.forEach((l, i) => expect(l.id).toBe(`${s.course.id}-${slug(s.course.names![i])}`));
    }
    expect(practice.course.id).toBe("builtin-el-dia-de-mi-suerte-practice");
    expect(practice.lessons[0].id).toBe("builtin-el-dia-de-mi-suerte-practice-cm-left-hand");
    const all = [...BUILTIN_LESSONS, ...BUILTIN_SONGS.flatMap((s) => s.lessons)].map((l) => l.id);
    expect(new Set(all).size).toBe(all.length);
  });

  it("makes well-formed built-in piano lessons in C minor", () => {
    for (const l of BUILTIN_SONGS.flatMap((s) => s.lessons)) {
      expect(isUsableLesson(l), l.id).toBe(true);
      expect(l.source).toBe("builtin");
      expect(l.instrument).toBe("piano");
      expect(l.bpm).toBeGreaterThanOrEqual(TEMPO_MIN);
      expect(l.bpm).toBeLessThanOrEqual(TEMPO_MAX);
      expect(l.key).toBe(-3);
      expect(l.grid).toBeDefined();
    }
  });

  it("plays each exercise one way, as the plan says, so every step is one step", () => {
    for (const s of BUILTIN_SONGS) {
      expect(s.lessons.map((l) => stepHandsFor(l).join())).toEqual([
        ...["L", "R", "R", "BOTH", "L", "R", "R", "BOTH"],
        ...Array(11).fill("BOTH"),
      ]);
      expect(
        songState(s.course, {}, (id) => stepHandsFor(s.lessons.find((l) => l.id === id)!)).steps.flatMap((p) => p.hands),
      ).toHaveLength(19);
    }
    expect(practice.lessons.map((l) => l.bpm)).toEqual([
      ...Array(8).fill(80),
      100, 100, 120, 120, 100, 100, 120, 140, 160, 180, 198,
    ]);
  });

  it("plays every note the transcription has, the left hand's passing notes included", () => {
    for (const s of BUILTIN_SONGS) {
      // The hand an exercise is for: Cm and G, without octaves and with.
      // 05 is the handoff's "full left hand", 10 notes where its basic one
      // has 8.
      expect(s.lessons.slice(0, 8).map(played)).toEqual([8, 8, 12, 20, 10, 8, 12, 22]);
      // The sections, each with the passing notes of its bars.
      expect(s.lessons.slice(8, 15).map(played)).toEqual([42, 42, 334, 164, 92, 248, 68]);
      // The whole song, every optional note on: 4,290 attacks and 134 more.
      for (const whole of s.lessons.slice(15)) {
        expect(whole.notes).toHaveLength(4424);
        expect(whole.bars).toBe(255);
      }
    }
  });

  it("writes the performance's chords as chords, like the practice version's", () => {
    // One file was written and the other played, its fingers leaving the keys
    // one by one: the same chords, which a hundred and two times came out as
    // two voices with stems both ways.
    expect(practice.lessons.every((l) => !wasPlayed(l))).toBe(true);
    expect(performance.lessons.every((l) => wasPlayed(l))).toBe(true);
    for (const l of [...practice.lessons, ...performance.lessons]) {
      const beats = scoreOf(l).chords.map((c) => `${c.staff}:${c.beat}`);
      expect([l.name, beats.length - new Set(beats).size]).toEqual([l.name, 0]);
    }
  });

  it("draws the practice version's passing sixteenths close, not its bars twice as wide", () => {
    // Performance is on a quaver grid and drawn at a quaver lesson's zoom,
    // like the user's own songs. Practice has the left hand's passing C as a
    // sixteenth: every step with one in it was drawn at twice that (136), and
    // the user asked for it as compact as the rest (20 Dec 2026). They are
    // set as close as print sets two heads, and those steps a fifth wider.
    for (const l of performance.lessons) expect(sheetZoom(l), l.id).toBe(68);
    const zooms = practice.lessons.map(sheetZoom);
    expect(zooms.filter((z) => z > 68)).toHaveLength(12);
    for (const z of zooms) expect(z).toBeLessThanOrEqual(68 * 1.2 + 1e-9);
  });
});
