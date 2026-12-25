import { describe, it, expect } from "vitest";
import {
  barsWords,
  cardIndex,
  countWords,
  learnAside,
  lengthFacts,
  playedWords,
  statusOf,
  stepCards,
} from "../src/components/steps";
import { BUILTIN_SONGS } from "../src/data/songs";
import { BUILTIN_LESSONS } from "../src/data/lessons";
import { songState, stepKey, type Course, type CourseProgress } from "../src/engine/course";
import { describeStep, stepHandsFor } from "../src/engine/hands";
import { lessonKey } from "../src/engine/lesson-edit";
import type { Lesson, NoteEvent } from "../src/engine/types";

/** The cards the column shows for a song, as the app builds them. */
function cardsOf(course: Course, lessons: readonly Lesson[], progress: CourseProgress = {}) {
  const lessonOf = (id: string) => lessons.find((l) => l.id === id);
  const state = songState(course, progress, (id) => stepHandsFor(lessonOf(id)!));
  return stepCards(state, lessonOf);
}

describe("the steps of a song file", () => {
  const [practice] = BUILTIN_SONGS;
  const cards = cardsOf(practice.course, practice.lessons);
  const gLeft = cards.findIndex((c) => c.title === "G left hand");

  it("is a card for every exercise, named as the file names it", () => {
    expect(cards).toHaveLength(19);
    expect(cards.map((c) => c.title)).toEqual(practice.course.names);
    // One way each, so there are no parts to set apart.
    expect(cards.some((c) => c.gap)).toBe(false);
  });

  it("says which hand, the tempo and how long, and what to listen for", () => {
    const lesson = practice.lessons[gLeft];
    expect(cards[gLeft]).toMatchObject({
      hand: "L",
      facts: "LEFT HAND · 80 BPM · 1 BAR × 13",
      hint: lesson.hint,
    });
  });

  it("suggests the first exercise before anything is played, and every card says not played", () => {
    expect(cards.filter((c) => c.suggested).map((c) => c.title)).toEqual([cards[0].title]);
    expect(cards.every((c) => c.status.text === "NOT PLAYED")).toBe(true);
  });

  it("marks what is passed, what is short and by how much, and moves the suggestion on", () => {
    const ids = practice.course.lessonIds;
    const progress = {
      [stepKey(ids[0], cards[0].hand)]: 0.94,
      [stepKey(ids[gLeft], "L")]: 0.74,
    };
    const after = cardsOf(practice.course, practice.lessons, progress);
    expect(after[0]).toMatchObject({ state: "passed", best: 0.94, status: { text: "PASSED", tone: "quiet" } });
    expect(after[gLeft]).toMatchObject({ state: "todo", best: 0.74, status: { text: "6 TO GO", tone: "mark" } });
    expect(after.findIndex((c) => c.suggested)).toBe(1);
  });
});

describe("a piano song whose file names no step and no hand", () => {
  // Two parts and the full song, each with a left-hand chord under a
  // right-hand tune, the hands stated as a two-track clip states them.
  const notes = (root: number): NoteEvent[] => [
    { time: 0, pitch: root, duration: 2, hand: "L" },
    { time: 0, pitch: root + 4, duration: 2, hand: "L" },
    { time: 0, pitch: root + 7, duration: 2, hand: "L" },
    { time: 0, pitch: root + 24, hand: "R" },
    { time: 1, pitch: root + 26, hand: "R" },
    { time: 2, pitch: root + 28, hand: "R" },
    { time: 3, pitch: root + 31, hand: "R" },
  ];
  const lesson = (id: string, name: string, root: number): Lesson => ({
    id,
    name,
    instrument: "piano",
    bpm: 90,
    bars: 1,
    beatsPerBar: 4,
    repeats: 8,
    notes: notes(root),
    source: "midi-import",
  });
  const lessons = [lesson("a", "Intro clip", 48), lesson("b", "Verse clip", 53), lesson("full", "Whole song clip", 48)];
  const course: Course = { id: "s", name: "My song", lessonIds: ["a", "b", "full"] };
  const cards = cardsOf(course, lessons);

  it("gives each part a card for each hand and one for both, and the full song one", () => {
    expect(cards.map((c) => c.title)).toEqual([
      "Part A · right hand",
      "Part A · left hand",
      "Part A · both hands",
      "Part B · right hand",
      "Part B · left hand",
      "Part B · both hands",
      "Whole song clip",
    ]);
    expect(cards.map((c) => c.hand).join()).toBe("R,L,BOTH,R,L,BOTH,BOTH");
  });

  it("leaves a gap before each part after the first, the full song included", () => {
    expect(cards.map((c) => c.gap)).toEqual([false, false, false, true, false, false, true]);
  });

  it("says what each hand plays, since a clip only says it was imported", () => {
    expect(cards[0].hint).toBe(describeStep(lessons[0].notes, "R", "Part A", lessonKey(lessons[0])));
    expect(cards[1].hint).toBe(describeStep(lessons[0].notes, "L", "Part A", lessonKey(lessons[0])));
    expect(cards[6].hint).toBe(describeStep(lessons[2].notes, "BOTH", "the song", lessonKey(lessons[2])));
  });

  it("names the part's place on a card not named for its hand", () => {
    expect(cards[0].facts).toBe("RIGHT HAND · 90 BPM · 1 BAR × 8");
    expect(cards[6].facts).toBe("FULL SONG · BOTH HANDS · 90 BPM · 1 BAR × 8");
  });

  it("rings one card: the step to play next, not every step of its part", () => {
    expect(cards.map((c) => c.suggested)).toEqual([true, false, false, false, false, false, false]);
    // The right hand passed: the ring moves to the left, in the same part.
    const after = cardsOf(course, lessons, { [stepKey("a", "R")]: 0.9 });
    expect(after.map((c) => c.suggested)).toEqual([false, true, false, false, false, false, false]);
  });

  it("leaves out a part whose lesson is no longer there, and keeps the rest", () => {
    const lessonOf = (id: string) => [lessons[0], lessons[2]].find((l) => l.id === id);
    const state = songState(course, {}, (id) => {
      const l = lessonOf(id);
      return l ? stepHandsFor(l) : ["BOTH"];
    });
    expect(stepCards(state, lessonOf).map((c) => c.lessonId)).toEqual(["a", "a", "a", "full"]);
  });

  it("finds a card by its lesson and hand, or the lesson's first", () => {
    expect(cardIndex(cards, "b", "L")).toBe(4);
    expect(cardIndex(cards, "b", "BOTH")).toBe(5);
    expect(cardIndex(cards, "full", "R")).toBe(6);
    expect(cardIndex(cards, "gone", "BOTH")).toBe(-1);
  });
});

describe("a pads song", () => {
  const pads = BUILTIN_LESSONS.filter((l) => l.instrument === "pads").slice(0, 3);
  const course: Course = { id: "p", name: "Grooves", lessonIds: pads.map((l) => l.id) };
  const cards = cardsOf(course, pads);

  it("is a card a part, named after its lesson, with the lesson's own hint", () => {
    expect(cards.map((c) => c.title)).toEqual(pads.map((l) => l.name));
    expect(cards.map((c) => c.hint)).toEqual(pads.map((l) => l.hint ?? ""));
    expect(cards[0].facts).toBe(`PART A · PADS · ${pads[0].bpm} BPM · 1 BAR × 16`);
    expect(cards[2].facts.startsWith("FULL SONG · PADS")).toBe(true);
  });
});

describe("what a card and the learn view say", () => {
  it("says how long a step is", () => {
    expect(lengthFacts(1, 13)).toBe("1 BAR × 13");
    expect(lengthFacts(8, 2)).toBe("8 BARS × 2");
    expect(lengthFacts(16, 1)).toBe("16 BARS");
  });

  it("gives each state its status", () => {
    expect(statusOf("passed", 0.9)).toEqual({ text: "PASSED", tone: "quiet" });
    expect(statusOf("todo", 0.74)).toEqual({ text: "6 TO GO", tone: "mark" });
    expect(statusOf("todo", null)).toEqual({ text: "NOT PLAYED", tone: "quiet" });
  });

  it("counts in words to twenty and in figures past it", () => {
    expect(countWords(13)).toBe("THIRTEEN");
    expect(countWords(25)).toBe("25");
    expect(barsWords(1)).toBe("ONE BAR");
    expect(barsWords(255)).toBe("255 BARS");
    expect(playedWords(1)).toBe("");
    expect(playedWords(2)).toBe(", PLAYED TWICE");
    expect(playedWords(13)).toBe(", PLAYED 13 TIMES");
  });

  const aside = (o: Partial<Parameters<typeof learnAside>[0]>) =>
    learnAside({ hand: "L", twoHands: true, listening: false, noteByNote: false, bpm: 80, ...o });

  it("says which hand is greyed, what sounds while listening, and that nothing is graded note by note", () => {
    expect(aside({})).toBe("GREY: THE RIGHT HAND, PLAYED FOR YOU");
    expect(aside({ hand: "R" })).toBe("GREY: THE LEFT HAND, PLAYED FOR YOU");
    expect(aside({ listening: true })).toBe("LISTENING AT 80 BPM · BOTH HANDS SOUND, YOURS IN COLOUR");
    expect(aside({ noteByNote: true })).toBe("NOTE BY NOTE · NO CLOCK, NOTHING GRADED");
    expect(aside({ hand: "BOTH" })).toBe("BOTH HANDS");
    expect(aside({ hand: "BOTH", listening: true, bpm: 92.5 })).toBe("LISTENING AT 92.5 BPM");
  });

  it("names no other hand where the music has only one", () => {
    expect(aside({ twoHands: false })).toBe("");
    expect(aside({ twoHands: false, listening: true })).toBe("LISTENING AT 80 BPM");
    expect(aside({ hand: "BOTH", twoHands: false })).toBe("");
  });
});
