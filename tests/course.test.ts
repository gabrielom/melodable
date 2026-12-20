import { describe, it, expect } from "vitest";
import {
  PASS_MARK,
  PASS_PERCENT,
  type Course,
  type HandsOf,
  applySongEdit,
  handToPlay,
  passes,
  pointsToGo,
  qualifies,
  sentenceCase,
  songState,
  stepLabel,
  stepReport,
  stepKey,
  stepsOf,
  usableCourses,
  usableProgress,
  usableSongEdits,
  withRun,
} from "../src/engine/course";
import { TEMPO_MAX, TEMPO_MIN, shownTempo } from "../src/engine/types";
import type { StepHand } from "../src/engine/hands";

const SONG: Course = { id: "c1", name: "El Día de Mi Suerte", lessonIds: ["a", "b", "c", "d", "full"] };
const states = (p: Record<string, number>) => stepsOf(SONG, p).map((s) => s.state);

describe("stepLabel", () => {
  it("letters the parts and calls the last one the full song", () => {
    expect([0, 1, 2, 3, 4].map((i) => stepLabel(i, 5))).toEqual([
      "PART A",
      "PART B",
      "PART C",
      "PART D",
      "FULL SONG",
    ]);
  });

  it("works for any number of steps", () => {
    expect([0, 1].map((i) => stepLabel(i, 2))).toEqual(["PART A", "FULL SONG"]);
  });

  it("is written in a sentence with the part's letter kept a capital", () => {
    expect(sentenceCase("PART A")).toBe("Part A");
    expect(sentenceCase("PART D")).toBe("Part D");
    expect(sentenceCase("FULL SONG")).toBe("Full song");
  });
});

describe("passes", () => {
  it("is 80%", () => {
    expect(PASS_MARK).toBe(0.8);
    expect(PASS_PERCENT).toBe(80);
    expect(passes(0.8)).toBe(true);
    expect(passes(0.79)).toBe(false);
  });

  it("judges the number the summary shows, not the one behind it", () => {
    // 79.6% is shown as 80 — refusing it beside a mark of 80 would argue with itself.
    expect(passes(0.796)).toBe(true);
    expect(passes(0.794)).toBe(false);
  });

  it("counts what is left in the same whole points", () => {
    expect(pointsToGo(0.72)).toBe(8);
    expect(pointsToGo(0.794)).toBe(1);
    expect(pointsToGo(0.9)).toBe(0);
  });
});

describe("stepsOf", () => {
  it("leaves every section open on a fresh song", () => {
    // Nothing is locked — the user moves between sections freely.
    expect(states({})).toEqual(Array(5).fill("todo"));
  });

  it("marks a section complete at the mark, and only that", () => {
    expect(states({ a: 0.91, b: 0.86 })).toEqual(["passed", "passed", "todo", "todo", "todo"]);
  });

  it("keeps a section to do, with its best, until it reaches the mark", () => {
    expect(stepsOf(SONG, { c: 0.72 })[2]).toMatchObject({ state: "todo", best: 0.72 });
  });

  it("completes a section played out of order", () => {
    expect(states({ c: 0.95 })).toEqual(["todo", "todo", "passed", "todo", "todo"]);
    expect(states({ full: 0.9 })[4]).toBe("passed");
  });

  it("completes everything once every section lands", () => {
    expect(states({ a: 0.9, b: 0.9, c: 0.9, d: 0.9, full: 0.83 })).toEqual(Array(5).fill("passed"));
  });
});

describe("what is suggested", () => {
  it("suggests the first section not yet complete, in the song's order", () => {
    expect(songState(SONG, {}).suggested).toBe(0);
    expect(songState(SONG, { a: 0.9, b: 0.9 }).suggested).toBe(2);
    // Skipping ahead does not move the suggestion past what is still to do.
    expect(songState(SONG, { a: 0.9, c: 0.9 }).suggested).toBe(1);
  });

  it("suggests nothing once the song is complete", () => {
    const s = songState(SONG, { a: 0.9, b: 0.9, c: 0.9, d: 0.9, full: 0.9 });
    expect(s.suggested).toBeNull();
    expect(s.complete).toBe(true);
    expect(s.passedCount).toBe(5);
  });
});

describe("what a run counts for", () => {
  it("only counts at the lesson's own tempo or faster", () => {
    expect(qualifies(200, 200)).toBe(true);
    expect(qualifies(210, 200)).toBe(true);
    expect(qualifies(199.9, 200)).toBe(false);
  });

  it("judges a run at the tempo the bar showed for it", () => {
    // Ableton Link carries tempo as whole microseconds a beat, so Live at 78
    // BPM reaches a peer as 77.99998: the bar reads 78.0, and a run at the
    // lesson's own tempo was turned away as too slow.
    const fromLive = (bpm: number) => 60e6 / Math.round(60e6 / bpm);
    expect(fromLive(78)).toBeLessThan(78);
    expect(qualifies(fromLive(78), 78)).toBe(true);
    for (let bpm = TEMPO_MIN; bpm <= TEMPO_MAX; bpm++) {
      expect(qualifies(fromLive(bpm), bpm), `${bpm} BPM`).toBe(true);
    }
    // A tenth is as fine as the bar reads, and as fine as this judges.
    expect(shownTempo(77.96)).toBe(78);
    expect(qualifies(77.96, 78)).toBe(true);
    expect(shownTempo(77.94)).toBe(77.9);
    expect(qualifies(77.94, 78)).toBe(false);
    // A lesson is passable at its own tempo, whatever was stored for it.
    expect(qualifies(77.94, 77.94)).toBe(true);
    expect(qualifies(77.96, 77.96)).toBe(true);
  });

  it("ignores a slower run, however good", () => {
    expect(withRun({}, "a", 0.99, 160, 200)).toEqual({});
  });

  it("keeps the best qualifying run and never takes a pass away", () => {
    let p = withRun({}, "a", 0.7, 200, 200);
    expect(p).toEqual({ a: 0.7 });
    p = withRun(p, "a", 0.85, 200, 200);
    expect(p).toEqual({ a: 0.85 });
    const same = withRun(p, "a", 0.6, 200, 200);
    expect(same).toBe(p);
  });
});

describe("stepReport", () => {
  it("says a run completed its section, and points on to the next", () => {
    const r = stepReport(SONG, { a: 0.91 }, { a: 0.91, b: 0.86 }, "b", true)!;
    expect(r.label).toBe("PART B");
    expect(r.justPassed).toBe(true);
    expect(r.passedCount).toBe(2);
    expect(r.complete).toBe(false);
    expect(r.suggested).toBe(2);
    expect(r.following?.step.label).toBe("PART C");
  });

  it("still points on after a run short of the mark — nothing is locked", () => {
    const r = stepReport(SONG, { a: 0.9, b: 0.9 }, { a: 0.9, b: 0.9, c: 0.72 }, "c", true)!;
    expect(r.justPassed).toBe(false);
    expect(r.following?.step).toMatchObject({ label: "PART D", state: "todo" });
  });

  it("carries that a run did not qualify, so the screen can say why", () => {
    const p = { a: 0.9 };
    const r = stepReport(SONG, p, p, "b", false)!;
    expect(r.qualified).toBe(false);
    expect(r.justPassed).toBe(false);
  });

  it("calls the song complete when its last section lands, whichever that is", () => {
    const before = { a: 0.9, b: 0.9, d: 0.9, full: 0.9 };
    const r = stepReport(SONG, before, { ...before, c: 0.83 }, "c", true)!;
    expect(r.complete).toBe(true);
    expect(r.justPassed).toBe(true);
    expect(r.suggested).toBeNull();
  });

  it("has nothing after the full song", () => {
    const r = stepReport(SONG, {}, { full: 0.83 }, "full", true)!;
    expect(r.following).toBeNull();
    expect(r.complete).toBe(false);
  });

  it("does not re-announce a section already complete", () => {
    const p = { a: 0.9, b: 0.9 };
    const r = stepReport(SONG, p, { a: 0.95, b: 0.9 }, "a", true)!;
    expect(r.justPassed).toBe(false);
  });

  it("has nothing to say about a lesson outside the song", () => {
    expect(stepReport(SONG, {}, {}, "elsewhere", true)).toBeNull();
  });
});

describe("parts learned one hand at a time (handoff 15)", () => {
  // A piano song: every part has both hands to learn, the full song does not.
  const PIANO: HandsOf = () => ["R", "L", "BOTH"];
  const R = (id: string) => stepKey(id, "R");
  const L = (id: string) => stepKey(id, "L");

  it("gives each part R, L and BOTH, and the full song BOTH alone", () => {
    const steps = stepsOf(SONG, {}, PIANO);
    expect(steps.slice(0, 4).every((s) => s.hands.map((h) => h.hand).join() === "R,L,BOTH")).toBe(true);
    expect(steps[4].hands.map((h) => h.hand)).toEqual(["BOTH"]);
    expect(songState(SONG, {}, PIANO).stepCount).toBe(13);
  });

  it("keeps a part score saved before hands existed as its both-hands best", () => {
    // The key a part's score was always stored under is the BOTH step's.
    expect(stepKey("c", "BOTH")).toBe("c");
    const c = stepsOf(SONG, { c: 0.86 }, PIANO)[2];
    expect(c.hands[2]).toMatchObject({ hand: "BOTH", best: 0.86, state: "passed" });
    expect(c.state).toBe("passed");
  });

  it("completes a part on its both-hands step alone — the hands are practice", () => {
    expect(stepsOf(SONG, { [R("a")]: 0.95, [L("a")]: 0.95 }, PIANO)[0].state).toBe("todo");
    expect(stepsOf(SONG, { a: 0.8 }, PIANO)[0].state).toBe("passed");
  });

  it("counts parts, not steps", () => {
    const p = { a: 0.9, [R("b")]: 0.9, [L("b")]: 0.9 };
    expect(songState(SONG, p, PIANO).passedCount).toBe(1);
  });

  it("suggests the first part not complete, at its first step not yet passed", () => {
    const p = { a: 0.91, b: 0.86, [R("c")]: 0.88, [L("c")]: 0.72 };
    const st = songState(SONG, p, PIANO);
    expect(st.suggested).toBe(2);
    expect(st.suggestedHand).toBe("L");
    // Nothing played yet: part A, right hand.
    expect(songState(SONG, {}, PIANO).suggestedHand).toBe("R");
    // Everything complete: nothing to suggest.
    const done = { a: 0.9, b: 0.9, c: 0.9, d: 0.9, full: 0.9 };
    expect(songState(SONG, done, PIANO).suggestedHand).toBeNull();
  });

  it("plays a complete part with both hands, and an incomplete one at its first open step", () => {
    const steps = stepsOf(SONG, { a: 0.9, [R("b")]: 0.9 }, PIANO);
    expect(handToPlay(steps[0])).toBe("BOTH");
    expect(handToPlay(steps[1])).toBe("L");
  });

  it("records a hand's run under its own key", () => {
    expect(withRun({}, L("c"), 0.72, 200, 200)).toEqual({ "c#L": 0.72 });
  });

  it("sends NEXT through the hands, then on to the next part", () => {
    const after = { [R("c")]: 0.88 };
    const r = stepReport(SONG, {}, after, "c", true, "R", PIANO)!;
    expect(r.hand).toBe("R");
    expect(r.handed).toBe(true);
    expect(r.justPassed).toBe(true);
    expect(r.partJustPassed).toBe(false);
    expect(r.following).toMatchObject({ index: 2, hand: "L" });

    const both = stepReport(SONG, after, { ...after, c: 0.83 }, "c", true, "BOTH", PIANO)!;
    expect(both.partJustPassed).toBe(true);
    expect(both.following).toMatchObject({ index: 3, hand: "R" });
  });

  it("goes past the hands of a part already complete", () => {
    const p = { d: 0.9 };
    const r = stepReport(SONG, p, { ...p, c: 0.85 }, "c", true, "BOTH", PIANO)!;
    expect(r.following).toMatchObject({ index: 3, hand: "BOTH" });
  });

  it("keeps a pads song one step a part", () => {
    const steps = stepsOf(SONG, {}, () => ["BOTH"]);
    expect(steps.every((s) => s.hands.length === 1)).toBe(true);
    expect(stepReport(SONG, {}, { a: 0.5 }, "a", true, "BOTH", () => ["BOTH"])!.handed).toBe(false);
  });
});

describe("a song file's exercises, each played one way", () => {
  // Named steps, as a song file writes them: an exercise for each hand, one
  // for both, and the whole song.
  const FILE: Course = {
    id: "c9",
    name: "El Día de Mi Suerte new",
    lessonIds: ["lh", "rh", "both", "full"],
    names: ["Cm left hand", "Cm right hand", "Cm both hands", "Complete song, 200 BPM"],
  };
  const own: Record<string, StepHand[]> = { lh: ["L"], rh: ["R"], both: ["BOTH"], full: ["BOTH"] };
  const ONE_WAY: HandsOf = (id) => own[id];

  it("names each step as written: in capitals on a chip, as written in a sentence", () => {
    const steps = stepsOf(FILE, {}, ONE_WAY);
    expect(steps.map((s) => s.label)).toEqual([
      "CM LEFT HAND",
      "CM RIGHT HAND",
      "CM BOTH HANDS",
      "COMPLETE SONG, 200 BPM",
    ]);
    expect(steps.map((s) => s.title)).toEqual(FILE.names);
    expect(songState(FILE, {}, ONE_WAY).named).toBe(true);
    // A song combined by hand is still named by its places.
    expect(stepsOf(SONG, {}).map((s) => s.title)).toEqual(["Part A", "Part B", "Part C", "Part D", "Full song"]);
    expect(songState(SONG, {}).named).toBe(false);
    // Names that are only the places say nothing a place does not.
    const placed = { ...SONG, names: ["Part A", "Part B", "Part C", "Part D", "Full song"] };
    expect(songState(placed, {}).named).toBe(false);
  });

  it("gives an exercise for one hand that one step, and no both-hands step after it", () => {
    const steps = stepsOf(FILE, {}, ONE_WAY);
    expect(steps.map((s) => s.hands.map((h) => h.hand).join())).toEqual(["L", "R", "BOTH", "BOTH"]);
    expect(songState(FILE, {}, ONE_WAY).stepCount).toBe(4);
  });

  it("completes an exercise for one hand on that hand's run, kept under the hand's key", () => {
    const p = withRun({}, stepKey("lh", "L"), 0.85, 80, 80);
    expect(p).toEqual({ "lh#L": 0.85 });
    expect(stepsOf(FILE, p, ONE_WAY)[0]).toMatchObject({ state: "passed", best: 0.85 });
    expect(songState(FILE, p, ONE_WAY)).toMatchObject({ passedCount: 1, suggested: 1, suggestedHand: "R" });
  });

  it("plays an exercise for one hand with that hand, complete or not", () => {
    expect(handToPlay(stepsOf(FILE, {}, ONE_WAY)[0])).toBe("L");
    expect(handToPlay(stepsOf(FILE, { "lh#L": 0.9 }, ONE_WAY)[0])).toBe("L");
  });

  it("calls the exercise complete, and sends NEXT on to the next at its own hand", () => {
    const r = stepReport(FILE, {}, { "lh#L": 0.9 }, "lh", true, "L", ONE_WAY)!;
    expect(r).toMatchObject({
      label: "CM LEFT HAND",
      title: "Cm left hand",
      hand: "L",
      handed: false,
      justPassed: true,
      partJustPassed: true,
    });
    expect(r.following).toMatchObject({ index: 1, hand: "R" });
  });

  it("is never read back from the store as built in, or as named", () => {
    // A song file's songs ship with the app and are never stored, so a
    // stored song saying it is one was not written by this app.
    const ids = ["lh", "rh", "both", "full"];
    expect(usableCourses([{ ...FILE, builtin: true }], ids)).toEqual([
      { id: "c9", name: "El Día de Mi Suerte new", lessonIds: ids },
    ]);
  });
});

describe("renaming a song", () => {
  it("takes a name and a description, and keeps the old name for a blank one", () => {
    expect(applySongEdit(SONG, { name: "  Lavoe  ", hint: " Montuno " })).toEqual({
      ...SONG,
      name: "Lavoe",
      hint: "Montuno",
    });
    expect(applySongEdit(SONG, { name: "   " }).name).toBe("El Día de Mi Suerte");
    // A description can be emptied.
    expect(applySongEdit({ ...SONG, hint: "Old" }, { hint: "" }).hint).toBe("");
    // The song it was given is left as it was.
    expect(SONG.name).toBe("El Día de Mi Suerte");
  });

  it("reads a built-in song's saved name and description back as text, and nothing else", () => {
    expect(
      usableSongEdits({
        a: { name: "Mine", hint: "Notes", bpm: 90 },
        b: { name: 3, hint: null },
        c: "renamed",
        d: null,
      }),
    ).toEqual({ a: { name: "Mine", hint: "Notes" }, b: {} });
    expect(usableSongEdits(null)).toEqual({});
    expect(usableSongEdits([{ name: "x" }])).toEqual({});
  });
});

describe("reading songs back from the store", () => {
  it("keeps a well-formed song", () => {
    expect(usableCourses([SONG], ["a", "b", "c", "d", "full"])).toEqual([SONG]);
  });

  it("drops a step whose lesson is gone, and a song left with under two", () => {
    const got = usableCourses(
      [SONG, { id: "c2", name: "x", lessonIds: ["q", "gone"] }],
      ["a", "b", "full", "q"],
    );
    expect(got).toEqual([{ ...SONG, lessonIds: ["a", "b", "full"] }]);
  });

  it("lets a lesson belong to one song only", () => {
    const got = usableCourses(
      [SONG, { id: "c2", name: "x", lessonIds: ["a", "b", "z"] }],
      ["a", "b", "c", "d", "full", "z"],
    );
    expect(got.map((c) => c.id)).toEqual(["c1"]);
  });

  it("takes a lesson listed twice in one song as one step", () => {
    const got = usableCourses(
      [{ id: "c2", name: "x", lessonIds: ["a", "a", "b", "a"] }],
      ["a", "b"],
    );
    expect(got).toEqual([{ id: "c2", name: "x", lessonIds: ["a", "b"] }]);
    // …and a song that was only ever one lesson, twice, is not a song.
    expect(usableCourses([{ id: "c3", name: "x", lessonIds: ["a", "a"] }], ["a"])).toEqual([]);
  });

  it("keeps the first of two songs under one id, and none under no id", () => {
    const got = usableCourses(
      [
        { id: "c1", name: "first", lessonIds: ["a", "b"] },
        { id: "c1", name: "second", lessonIds: ["c", "d"] },
        { id: "", name: "nameless", lessonIds: ["c", "d"] },
      ],
      ["a", "b", "c", "d"],
    );
    expect(got.map((c) => c.name)).toEqual(["first"]);
  });

  it("does not trust what it is handed", () => {
    expect(usableCourses(null, [])).toEqual([]);
    expect(usableCourses([1, { id: 2 }], ["a"])).toEqual([]);
    expect(usableProgress({ c1: { a: 0.9, b: "x", c: 7 }, c2: null })).toEqual({ c1: { a: 0.9 } });
  });
});
