import type { HitResult } from "@/engine/scoring";
import { describe, it, expect } from "vitest";
import {
  Scorer,
  classify,
  endWithPattern,
  inRun,
  lessonTargets,
  lessonRepeats,
  visibleLoopSpan,
  previewInstances,
  weakestLanes,
  WEAKEST_LANES,
  type LaneStat,
  type TargetNote,
} from "../src/engine/scoring";
import { TIMING_WINDOWS, WRONG_GRACE } from "../src/engine/types";
import { noteToPad } from "../src/engine/gm";
import { Transport } from "../src/engine/transport";
import type { Lesson } from "../src/engine/types";

/**
 * A strike now answers with what it turned out to be, so these unwrap it. A
 * `null` rating here means "hit nothing", which is what the old `null` return
 * meant — except that it is now scored.
 */
const rate = (r: HitResult) => (r.kind === "hit" ? r.rating : null);
const inst = (r: HitResult) => (r.kind === "hit" ? r.instance : null);

describe("classify", () => {
  it("grades the tight windows by absolute offset, in either direction", () => {
    expect(classify(0)).toBe("perfect");
    expect(classify(-0.02)).toBe("perfect");
    expect(classify(TIMING_WINDOWS.perfect)).toBe("perfect");
    expect(classify(-TIMING_WINDOWS.perfect)).toBe("perfect");
    expect(classify(0.05)).toBe("great");
    expect(classify(-0.05)).toBe("great");
    expect(classify(TIMING_WINDOWS.great)).toBe("great");
    expect(classify(-TIMING_WINDOWS.great)).toBe("great");
  });

  it("splits the loose band by direction: ahead is early, behind is late", () => {
    expect(classify(-0.09)).toBe("early"); // struck before the note
    expect(classify(0.09)).toBe("late"); // struck after it
    expect(classify(-TIMING_WINDOWS.loose)).toBe("early");
    expect(classify(TIMING_WINDOWS.loose)).toBe("late");
    // just outside the great window, so direction starts mattering here
    expect(classify(-(TIMING_WINDOWS.great + 0.001))).toBe("early");
    expect(classify(TIMING_WINDOWS.great + 0.001)).toBe("late");
  });

  it("is null outside every window, whichever side", () => {
    expect(classify(0.101)).toBeNull();
    expect(classify(-0.101)).toBeNull();
    expect(classify(-5)).toBeNull();
  });
});

describe("lessonTargets", () => {
  const lesson: Lesson = {
    id: "t",
    name: "t",
    instrument: "pads",
    bpm: 100,
    bars: 1,
    beatsPerBar: 4,
    source: "builtin",
    notes: [
      { time: 1, pitch: 38 }, // snare -> pad 13
      { time: 0, pitch: 36 }, // kick  -> pad 12
      { time: 2, pitch: 21 }, // unmapped -> dropped
    ],
  };

  it("routes pitches to lanes, drops unmapped, sorts by beat", () => {
    const targets = lessonTargets(lesson, noteToPad);
    expect(targets).toEqual([
      { lane: 12, beat: 0, duration: 0, written: 0 },
      { lane: 13, beat: 1, duration: 0, written: 0 },
    ]);
  });

  it("puts a lesson on the grid it carries, rather than one found from its few notes", () => {
    // A bar of a played clip: on the beat but a little late, and one offbeat.
    // Read alone it is crotchets, and the offbeat would land on beat 3.
    const sparse: Lesson = {
      ...lesson,
      instrument: "piano",
      bars: 1,
      notes: [
        { time: 0.06, pitch: 60, duration: 0.9 },
        { time: 1.06, pitch: 60, duration: 0.9 },
        { time: 2.06, pitch: 60, duration: 0.9 },
        { time: 2.56, pitch: 67, duration: 0.4 },
        { time: 3.06, pitch: 60, duration: 0.9 },
      ],
    };
    expect(lessonTargets(sparse, (p) => p).map((t) => t.beat)).toEqual([0, 1, 2, 3, 3]);
    expect(lessonTargets({ ...sparse, grid: 0.5 }, (p) => p).map((t) => t.beat)).toEqual([0, 1, 2, 2.5, 3]);
  });

  it("keeps one note where a clip has the same one twice", () => {
    // Two layers drawn on top of each other, as both imported I Follow Rivers
    // clips have. A key is struck once: the strike takes one of the pair and
    // the other was swept as a miss on every pass, however well it was played.
    const doubled: Lesson = {
      ...lesson,
      instrument: "piano",
      notes: [
        { time: 0, pitch: 60, duration: 0.5 },
        { time: 0, pitch: 60, duration: 2 },
        { time: 0, pitch: 64, duration: 1 },
        { time: 2, pitch: 60, duration: 1 },
      ],
    };
    const targets = lessonTargets(doubled, (p) => p);
    // One C at beat 0, as long as the longer of the two; the E beside it and
    // the C two beats on are different notes and stay.
    expect(targets).toEqual([
      { lane: 60, beat: 0, duration: 2, written: 2 },
      { lane: 64, beat: 0, duration: 1, written: 1 },
      { lane: 60, beat: 2, duration: 1, written: 1 },
    ]);

    // And so a clean pass of it is a clean pass.
    const scorer = new Scorer(targets);
    scorer.spawnLoop(0, (_, beat) => 10 + beat);
    for (const t of targets) expect(scorer.hit(t.lane, 10 + t.beat).kind).toBe("hit");
    expect(scorer.sweepMisses(100)).toEqual([]);
    expect(scorer.accuracy).toBe(1);
  });
});

// one kick lane note per beat, spb = 0.5 (times 0, 0.5s style via timeOf below)
const targets: TargetNote[] = [
  { lane: 12, beat: 0, duration: 0, written: 0 },
  { lane: 12, beat: 1, duration: 0, written: 0 },
  { lane: 13, beat: 2, duration: 0, written: 0 },
];
const timeOf = (loop: number, beat: number) => 10 + loop * 2 + beat * 0.5;

describe("scorer", () => {
  it("spawns a loop once", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    s.spawnLoop(0, timeOf);
    expect(s.instances).toHaveLength(3);
    expect(s.instances[0].time).toBeCloseTo(10);
    expect(s.instances[2].time).toBeCloseTo(11);
  });

  it("grades a hit against the nearest unresolved note in the lane", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);

    const res = s.hit(12, 10.01);
    expect(rate(res)).toBe("perfect");
    expect(inst(res)!.beat).toBe(0);
    expect(s.combo).toBe(1);

    // second hit near beat 1 grades against the remaining kick note
    const res2 = s.hit(12, 10.55);
    expect(rate(res2)).toBe("great");
    expect(inst(res2)!.beat).toBe(1);
    expect(s.combo).toBe(2);
    expect(s.bestCombo).toBe(2);
  });

  it("counts a strike that hits nothing as a wrong note", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    // Two ways to hit nothing, and one rule covers both: a lane whose only
    // note is a second away, and a lane of the lesson struck a second past
    // its last note.
    expect(s.hit(13, 10.0).kind).toBe("wrong");
    expect(s.hit(12, 11.5).kind).toBe("wrong");
    expect(s.wrongCount).toBe(2);
    // Charged like a note asked for and not played: no points, but counted.
    expect(s.accuracy).toBe(0);
    expect(s.combo).toBe(0);
    // And it stays out of the tally, which answers a different question —
    // how the *lesson's* notes went. None of them has been touched.
    for (const r of ["perfect", "great", "early", "late", "miss"] as const) {
      expect(s.tally[r]).toBe(0);
    }
  });

  it("breaks a combo that was running", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    s.hit(12, 10.0);
    s.hit(13, 11.0);
    expect(s.combo).toBe(2);
    s.hit(13, 14.0);
    expect(s.combo).toBe(0);
    expect(s.bestCombo).toBe(2);
  });

  it("dilutes accuracy in proportion, not to zero", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    s.hit(12, 10.0); // perfect
    s.hit(13, 11.0); // perfect
    expect(s.accuracy).toBe(1);
    s.hit(13, 14.0); // wrong
    // Two notes played perfectly and one strike that was not a note: three
    // events, two points.
    expect(s.accuracy).toBeCloseTo(2 / 3, 9);
  });

  it("does not charge a sloppy strike twice", () => {
    // The trap: a note struck 150ms late grades as nothing, and the note it
    // was aimed at is swept as a miss a moment later. Counting the strike as
    // a wrong note as well would take two zeros for one mistake.
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    expect(s.hit(12, 10.15).kind).toBe("ignored");
    expect(s.wrongCount).toBe(0);
    expect(s.accuracy).toBe(1); // nothing charged yet
    s.sweepMisses(10.4);
    // Exactly one charge, and it is the note's own miss.
    expect(s.tally.miss).toBeGreaterThanOrEqual(1);
    expect(s.wrongCount).toBe(0);
  });

  it("keeps that grace after the note has already been swept", () => {
    // The grace is about *aim*, not about the note still being available —
    // and by the time a late strike lands, the note it was aimed at has
    // usually been swept already. That is the case it exists for.
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    s.sweepMisses(10.4); // beat 0 is a miss now
    expect(s.hit(12, 10.15).kind).toBe("ignored");
    expect(s.wrongCount).toBe(0);
  });

  it("charges once the strike is beyond any note's reach", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    // Kick notes sit at 10.0 and 10.5. Exactly a grace away from the second
    // is still an attempt at it; a hair further is not.
    expect(s.hit(12, 10.75).kind).toBe("ignored");
    expect(s.hit(12, 10.76).kind).toBe("wrong");
    expect(s.wrongCount).toBe(1);
  });

  it("cannot call a strike wrong where the lane's notes are close together", () => {
    // Kick notes half a second apart leave no instant between them further
    // than the grace from both — so in a busy lane, being off the beat is a
    // bad attempt at a note and never an invented one. That is the rule
    // working: "completely out of time" has to mean completely.
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    for (const t of [10.2, 10.25, 10.3, 10.4]) {
      expect(s.hit(12, t).kind).not.toBe("wrong");
    }
    expect(s.wrongCount).toBe(0);
  });

  it("has nothing to say about a run with no wrong notes", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    s.hit(12, 10.0);
    expect(s.wrongCount).toBe(0);
  });

  it("does not double-resolve a note", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    expect(rate(s.hit(13, 11.0))).toBe("perfect");
    expect(rate(s.hit(13, 11.02))).toBeNull(); // nothing left in the lane
  });

  it("sweeps overdue notes as misses and resets the combo", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    s.hit(12, 10.0);
    expect(s.combo).toBe(1);

    // beat-1 kick (t=10.5) window closes at 10.6; snare at 11 still open
    const missed = s.sweepMisses(10.75);
    expect(missed).toHaveLength(1);
    expect(missed[0].rating).toBe("miss");
    expect(missed[0].beat).toBe(1);
    expect(s.combo).toBe(0);

    // accuracy is score-weighted: one perfect + one miss = 0.5
    expect(s.accuracy).toBeCloseTo(0.5);
  });

  it("weights accuracy by rating score", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    s.hit(12, 10.0); // perfect: 1.0
    s.hit(12, 10.58); // late (0.08 behind): 0.4
    expect(s.accuracy).toBeCloseTo(0.7);
  });

  it("prunes old loops and can respawn only newer ones", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    s.spawnLoop(1, timeOf);
    s.pruneBefore(1);
    expect(s.instances.every((i) => i.loopIndex >= 1)).toBe(true);
    s.spawnLoop(2, timeOf);
    expect(s.instances).toHaveLength(6);
  });

  it("retimes unresolved notes after a tempo change", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    s.hit(12, 10.0);
    const slower = (loop: number, beat: number) => 10 + loop * 4 + beat * 1.0;
    s.retime(slower);
    const byBeat = (b: number) => s.instances.find((i) => i.beat === b)!;
    expect(byBeat(0).time).toBeCloseTo(10); // resolved: untouched
    expect(byBeat(1).time).toBeCloseTo(11);
    expect(byBeat(2).time).toBeCloseTo(12);
  });

});

describe("chord grading (piano)", () => {
  // A C-major triad on beat 0: three lanes (pitches) sharing the same time.
  const chord: TargetNote[] = [
    { lane: 60, beat: 0, duration: 0, written: 0 },
    { lane: 64, beat: 0, duration: 0, written: 0 },
    { lane: 67, beat: 0, duration: 0, written: 0 },
  ];
  const timeOf = (loop: number, beat: number) => 5 + loop + beat * 0.5;

  it("grades each chord note independently, by its own pitch", () => {
    const s = new Scorer(chord);
    s.spawnLoop(0, timeOf); // all three at t=5

    expect(rate(s.hit(60, 5.0))).toBe("perfect");
    expect(rate(s.hit(64, 5.05))).toBe("great"); // 50ms late → great window
    expect(rate(s.hit(67, 5.0))).toBe("perfect");
    expect(s.combo).toBe(3);
    expect(s.accuracy).toBeGreaterThan(0.9);
  });

  it("counts a missing chord note as a miss, not the whole chord", () => {
    const s = new Scorer(chord);
    s.spawnLoop(0, timeOf);
    s.hit(60, 5.0);
    s.hit(64, 5.0);
    // never play G; its window closes
    const missed = s.sweepMisses(5.5);
    expect(missed).toHaveLength(1);
    expect(missed[0].lane).toBe(67);
    // two of three landed
    expect(s.accuracy).toBeCloseTo(2 / 3);
  });
});

describe("lessonRepeats", () => {
  const lesson = (over: Partial<Lesson>): Lesson => ({
    id: "t",
    name: "t",
    instrument: "pads",
    bpm: 120,
    bars: 1,
    beatsPerBar: 4,
    notes: [],
    source: "builtin",
    ...over,
  });

  it("uses the lesson's own repeat count when it has one", () => {
    expect(lessonRepeats(lesson({ repeats: 16 }))).toBe(16);
    expect(lessonRepeats(lesson({ repeats: 8, bars: 2 }))).toBe(8);
  });

  it("repeats a short pattern into a run of roughly the target length", () => {
    // 1 bar at 120bpm = 2s, so ~20 passes lands near 40s
    expect(lessonRepeats(lesson({}))).toBe(20);
    // 1 bar at 60bpm = 4s
    expect(lessonRepeats(lesson({ bpm: 60 }))).toBe(10);
  });

  it("plays a clip that is already long enough once", () => {
    // 16 bars at 120bpm = 32s: near the target already
    expect(lessonRepeats(lesson({ bars: 16 }))).toBe(1);
    // a full minute: still one pass, never zero
    expect(lessonRepeats(lesson({ bars: 30 }))).toBe(1);
  });

  it("never returns zero or a runaway count", () => {
    expect(lessonRepeats(lesson({ bars: 0 }))).toBe(1);
    expect(lessonRepeats(lesson({ bpm: 0 }))).toBe(1);
    expect(lessonRepeats(lesson({ repeats: 9999 }))).toBeLessThanOrEqual(64);
    // A stated half a repeat is one pass, not a run that is over before it starts.
    expect(lessonRepeats(lesson({ repeats: 0.5 }))).toBe(1);
  });
});

describe("run breakdown", () => {
  // two lanes, three notes each, so a lane can drift one way
  const two: TargetNote[] = [
    { lane: 12, beat: 0, duration: 0, written: 0 },
    { lane: 12, beat: 1, duration: 0, written: 0 },
    { lane: 13, beat: 2, duration: 0, written: 0 },
    { lane: 13, beat: 3, duration: 0, written: 0 },
  ];
  const at = (loop: number, beat: number) => 10 + loop * 4 + beat;

  it("tallies how many notes landed in each band", () => {
    const s = new Scorer(two);
    s.spawnLoop(0, at);
    s.hit(12, 10.0); // perfect
    s.hit(12, 11.05); // great
    s.hit(13, 12.08); // late
    s.sweepMisses(20); // the last one times out
    expect(s.tally).toEqual({ perfect: 1, great: 1, early: 0, late: 1, miss: 1 });
  });

  it("counts a swept note as a miss in the tally", () => {
    const s = new Scorer(two);
    s.spawnLoop(0, at);
    s.sweepMisses(20);
    expect(s.tally.miss).toBe(4);
  });
});

describe("visibleLoopSpan", () => {
  // The case that motivated it: a one-bar pattern in a five-bar lane. The
  // playhead is centred, so the lane reaches 10 beats either way and touches
  // five repeats at once — "current and next" covered two of them.
  const BEHIND = 10;
  const AHEAD = 10;

  it("covers every repeat the lane can see, not just the next one", () => {
    const s = visibleLoopSpan(20, 4, BEHIND, AHEAD);
    expect(s.first).toBe(2); // beat 10 falls in repeat 2
    expect(s.last).toBe(7); // beat 30 falls in repeat 7
  });

  it("keeps the trailing edge on screen", () => {
    // Anything pruned before `first` is off the left edge of the lane.
    const s = visibleLoopSpan(20, 4, BEHIND, AHEAD);
    const oldestVisibleBeat = 20 - BEHIND;
    expect(s.first * 4).toBeLessThanOrEqual(oldestVisibleBeat);
  });

  it("does not run off the start of the run", () => {
    const s = visibleLoopSpan(2, 4, BEHIND, AHEAD);
    expect(s.first).toBe(0);
  });

  it("still includes the current and next repeat when the window is unknown", () => {
    // First frame, or audio-only: the renderer has not drawn yet. This is the
    // behaviour the fixed `[loopIndex, loopIndex + 1]` used to guarantee, and
    // grading a strike just before a repeat's first note depends on it.
    const s = visibleLoopSpan(9, 4, 0, 0);
    expect(s.first).toBe(2);
    expect(s.last).toBe(3);
  });

  it("spawns the first repeat during the count-in, when absBeat is negative", () => {
    const s = visibleLoopSpan(-4, 4, BEHIND, AHEAD);
    expect(s.first).toBe(0);
    expect(s.last).toBeGreaterThanOrEqual(1);
  });

  it("handles a pattern longer than the lane", () => {
    // Eight-bar clip, lane sees ten beats: only the current repeat and its
    // neighbour are ever in view.
    const s = visibleLoopSpan(40, 32, BEHIND, AHEAD);
    expect(s.first).toBe(0);
    expect(s.last).toBe(2);
  });

  it("never returns an inverted range", () => {
    for (const absBeat of [-8, -1, 0, 3, 17, 100]) {
      for (const loopBeats of [1, 4, 16]) {
        const s = visibleLoopSpan(absBeat, loopBeats, BEHIND, AHEAD);
        expect(s.last).toBeGreaterThanOrEqual(s.first);
        expect(s.first).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe("previewInstances", () => {
  // Two lanes, notes on beats 0 and 2 of a 4-beat pattern.
  const pattern: TargetNote[] = [
    { lane: 12, beat: 0, duration: 0, written: 0 },
    { lane: 13, beat: 2, duration: 0, written: 0 },
  ];
  const SPB = 0.5; // 120bpm

  it("parks beat 0 exactly on the playhead", () => {
    const out = previewInstances(pattern, 4, 8, SPB, 100, 10);
    expect(out[0].beat).toBe(0);
    expect(out[0].time).toBeCloseTo(100);
  });

  it("lays later notes out ahead of it, at the lane's scroll rate", () => {
    const out = previewInstances(pattern, 4, 8, SPB, 100, 10);
    const at = (loop: number, beat: number) =>
      out.find((i) => i.loopIndex === loop && i.beat === beat)!;
    expect(at(0, 2).time).toBeCloseTo(101); // 2 beats * 0.5s
    expect(at(1, 0).time).toBeCloseTo(102); // one repeat later
    expect(at(2, 0).time).toBeCloseTo(104);
  });

  it("stops at the edge of what the lane can show", () => {
    const out = previewInstances(pattern, 4, 8, SPB, 100, 5);
    // beat 6 is past a 5-beat window; beat 4 is not.
    expect(out.some((i) => i.loopIndex === 1 && i.beat === 0)).toBe(true);
    expect(out.some((i) => i.loopIndex === 1 && i.beat === 2)).toBe(false);
  });

  it("never runs past the end of a short run", () => {
    const out = previewInstances(pattern, 4, 1, SPB, 100, 40);
    expect(out.every((i) => i.loopIndex === 0)).toBe(true);
  });

  it("fills the lane with an endless run, and stops there", () => {
    // A loop region never ends: the lane shows as many passes as it has room
    // for — ten of a four-beat pattern in forty beats, and the note that
    // starts the eleventh on the window's edge.
    const out = previewInstances(pattern, 4, Infinity, SPB, 100, 40);
    expect(Math.max(...out.map((i) => i.loopIndex))).toBe(10);
    expect(out.filter((i) => i.loopIndex === 10).map((i) => i.beat)).toEqual([0]);
  });

  it("numbers each instance by its place in the pattern", () => {
    const out = previewInstances(pattern, 4, 8, SPB, 100, 10);
    for (const i of out) expect(pattern[i.index]).toMatchObject({ lane: i.lane, beat: i.beat });
  });

  it("produces nothing resolved — the preview is never graded", () => {
    const out = previewInstances(pattern, 4, 8, SPB, 100, 10);
    expect(out.every((i) => !i.resolved && i.rating === null)).toBe(true);
  });

  it("is empty for a lesson with no notes", () => {
    expect(previewInstances([], 4, 8, SPB, 100, 10)).toEqual([]);
  });
});

describe("per-lane figures", () => {
  /**
   * The bug the first version had: it read the surviving instances at the end
   * of the run, and `pruneBefore` had long since dropped every earlier repeat —
   * so it described the last few repeats, not the run.
   */
  it("covers the whole run, including repeats that were pruned away", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    s.hit(12, 10);
    s.hit(12, 10.5);
    s.sweepMisses(11.5); // lane 13's note in loop 0 goes by unplayed
    s.spawnLoop(1, timeOf);
    s.hit(12, 12);
    s.hit(12, 12.5);
    s.hit(13, 13);
    s.pruneBefore(1);

    const byLane = new Map(s.laneStats().map((l) => [l.lane, l]));
    expect(byLane.get(12)).toMatchObject({ accuracy: 1, total: 4 });
    // One miss and one perfect across the run — not the perfect alone.
    expect(byLane.get(13)).toMatchObject({ accuracy: 0.5, total: 2 });
  });

  it("weights a lane the way the run is weighted", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    s.hit(12, 10.045); // great
    s.hit(12, 10.58); // late
    const l12 = s.laneStats().find((l) => l.lane === 12)!;
    expect(l12.accuracy).toBeCloseTo((0.75 + 0.4) / 2);
    expect(l12.late).toBe(1);
    expect(l12.early).toBe(0);
  });

  it("leaves wrong notes out of every lane, as they are left out of the tally", () => {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    s.hit(12, 10);
    expect(s.hit(40, 10.2).kind).toBe("wrong");
    const lanes = s.laneStats().map((l) => l.lane);
    expect(lanes).toEqual([12]);
    expect(s.laneStats()[0].accuracy).toBe(1);
  });
});

describe("weakestLanes", () => {
  const stat = (lane: number, accuracy: number, early = 0, late = 0, total = 10): LaneStat => ({
    lane,
    accuracy,
    early,
    late,
    total,
  });

  it("names the weakest five, lowest first, with the side each leant to", () => {
    const got = weakestLanes([
      stat(3, 0.83, 2, 2),
      stat(1, 0.64, 1, 5),
      stat(6, 0.95),
      stat(4, 0.9),
      stat(5, 0.92, 0, 3),
      stat(2, 0.76, 4, 1),
    ]);
    expect(WEAKEST_LANES).toBe(5);
    expect(got.map((l) => [l.lane, l.drift])).toEqual([
      [1, "late"],
      [2, "early"],
      [3, null],
      [4, null],
      [5, "late"],
    ]);
  });

  it("has nothing to show for a clean run", () => {
    expect(weakestLanes([stat(1, 1), stat(2, 1)])).toEqual([]);
  });

  it("leaves out a lane that reads 100, judged on the number shown", () => {
    expect(weakestLanes([stat(1, 0.996), stat(2, 0.994)]).map((l) => l.lane)).toEqual([2]);
  });

  it("breaks a tie toward the lane with more notes, then the lower lane", () => {
    const got = weakestLanes([stat(5, 0.7, 0, 0, 4), stat(2, 0.7, 0, 0, 12), stat(1, 0.7, 0, 0, 4)]);
    expect(got.map((l) => l.lane)).toEqual([2, 1, 5]);
  });
});

describe("where the count-in ends and the run begins", () => {
  it("opens one loose window before the first beat", () => {
    expect(inRun(10, 10)).toBe(true);
    expect(inRun(10 - TIMING_WINDOWS.loose, 10)).toBe(true);
    expect(inRun(10 - TIMING_WINDOWS.loose - 0.001, 10)).toBe(false);
    expect(inRun(9, 10)).toBe(false); // a beat early: the count-in
    expect(inRun(42, 10)).toBe(true);
  });

  it("grades a first note struck a little early, which the transport still calls count-in", () => {
    // 120 BPM, one bar of count-in: the run's first beat falls at 2.15s.
    const transport = new Transport({ bpm: 120, bars: 1, beatsPerBar: 4, totalLoops: 4 });
    transport.start(0);
    const s = new Scorer([{ lane: 60, beat: 0, duration: 0, written: 0 }]);
    s.spawnLoop(0, (loop, beat) => transport.timeOf(loop, beat));

    const runStart = transport.timeOfAbsBeat(0);
    const struck = runStart - 0.02;
    // The old gate: the handler runs before the beat, the transport says
    // count-in, and the strike was dropped — its note then swept as a miss.
    expect(transport.position(struck).countIn).toBe(true);

    expect(inRun(struck, runStart)).toBe(true);
    expect(rate(s.hit(60, struck))).toBe("perfect");
    expect(s.sweepMisses(runStart + 1)).toEqual([]);
    expect(s.accuracy).toBe(1);
  });

  it("still judges nothing in the count-in proper", () => {
    const transport = new Transport({ bpm: 120, bars: 1, beatsPerBar: 4 });
    transport.start(0);
    const runStart = transport.timeOfAbsBeat(0);
    // Tapping along with the count-in's clicks, a beat and half a beat ahead.
    expect(inRun(runStart - 0.5, runStart)).toBe(false);
    expect(inRun(runStart - 0.25, runStart)).toBe(false);
  });
});

describe("a note ends with its pattern", () => {
  it("leaves a note that fits alone, and stops one that does not", () => {
    expect(endWithPattern(0, 2, 8)).toBe(2);
    expect(endWithPattern(4, 4, 8)).toBe(4);
    expect(endWithPattern(6, 4, 8)).toBe(2);
    expect(endWithPattern(7.5, 9, 8)).toBe(0.5);
  });

  it("has nothing to stop a note at without a pattern length", () => {
    expect(endWithPattern(6, 4, 0)).toBe(4);
    expect(endWithPattern(6, 4, NaN)).toBe(4);
  });

  it("is applied where a lesson becomes targets, so every reader gets one length", () => {
    // A clip's last chord, held nine beats from the top of its last bar: the
    // pattern has four of them. A hold for the bar, not for a length nobody
    // can give.
    const lesson: Lesson = {
      id: "t",
      name: "t",
      instrument: "piano",
      bpm: 100,
      bars: 2,
      beatsPerBar: 4,
      source: "midi-import",
      notes: [
        { time: 0, pitch: 60, duration: 4 },
        { time: 4, pitch: 48, duration: 9 },
        { time: 7.5, pitch: 72, duration: 3 },
      ],
    };
    const got = lessonTargets(lesson, (p) => p);
    expect(got.map((t) => [t.lane, t.written, t.duration])).toEqual([
      [60, 4, 4],
      [48, 4, 4],
      // half a beat of room: written as a quaver, and no longer a hold
      [72, 0.5, 0],
    ]);
  });
});

describe("overlapping hand targets", () => {
  const target = { beat: 0, lane: 60, duration: 2, written: 2, hand: "R" as const };
  const targets = [{ ...target, accompaniment: true }, target];

  it("prefers a scorable note and then accompaniment over wrong-note grace", () => {
    const scorer = new Scorer(targets);
    scorer.spawnLoop(0, (_, beat) => beat);
    expect(scorer.hit(60, 0).kind).toBe("hit");
    expect(scorer.hit(60, 0.01).kind).toBe("along");
    expect(scorer.wrongCount).toBe(0);
  });

  it("builds identical raw instances in a preview and at the start of a run", () => {
    const scorer = new Scorer(targets);
    scorer.spawnLoop(0, (_, beat) => 1 + beat / 2);
    expect(scorer.instances).toEqual(previewInstances(targets, 4, 1, 0.5, 1, 4));
  });

  it("takes a strike exactly at the edge of the grace as playing along, and one past it as wrong", () => {
    const alone = [{ ...target, accompaniment: true }];
    const scorer = new Scorer(alone);
    scorer.spawnLoop(0, (_, beat) => beat);
    expect(scorer.hit(60, WRONG_GRACE).kind).toBe("along");
    expect(scorer.hit(60, -WRONG_GRACE).kind).toBe("along");
    expect(scorer.hit(60, WRONG_GRACE + 0.001).kind).toBe("wrong");
    expect(scorer.wrongCount).toBe(1);
  });
});

describe("a note instance, written out", () => {
  // The same note on the two clocks it is ever put on: a run's, through
  // `spawnLoop`, and the parked preview's. Written out in full, so a field
  // that went missing from one of them, or took the other's value, shows.
  const targets = [
    { beat: 0, lane: 48, duration: 0, written: 0.5, hand: "L" as const },
    { beat: 1.5, lane: 64, duration: 2, written: 2.5 },
    { beat: 3, lane: 67, duration: 0, written: 0.25, hand: "R" as const, accompaniment: true },
  ];
  const blank = { resolved: false, rating: null, heldFrom: null, releasedAt: null, hold: null };

  it("is spawned for a run's second pass with its own times and nothing played", () => {
    const scorer = new Scorer(targets);
    // Half a second a beat, four beats a pass, the run starting at 10s.
    scorer.spawnLoop(1, (loop, beat) => 10 + (loop * 4 + beat) * 0.5);
    expect(scorer.instances).toEqual([
      {
        id: "1:0", index: 0, lane: 48, beat: 0, loopIndex: 1, time: 12,
        accompaniment: false, hand: "L", duration: 0, endTime: 12, ...blank,
      },
      {
        id: "1:1", index: 1, lane: 64, beat: 1.5, loopIndex: 1, time: 12.75,
        accompaniment: false, duration: 2, endTime: 13.75, ...blank,
      },
      {
        id: "1:2", index: 2, lane: 67, beat: 3, loopIndex: 1, time: 13.5,
        accompaniment: true, hand: "R", duration: 0, endTime: 13.5, ...blank,
      },
    ]);
    // No hand is no key at all, not a key holding nothing.
    expect("hand" in scorer.instances[1]).toBe(false);
  });

  it("is previewed on the parked lane's clock, pass after pass, as far as the lane reaches", () => {
    const preview = previewInstances(targets, 4, 2, 0.5, 10, 6);
    expect(preview).toEqual([
      {
        id: "0:0", index: 0, lane: 48, beat: 0, loopIndex: 0, time: 10,
        accompaniment: false, hand: "L", duration: 0, endTime: 10, ...blank,
      },
      {
        id: "0:1", index: 1, lane: 64, beat: 1.5, loopIndex: 0, time: 10.75,
        accompaniment: false, duration: 2, endTime: 11.75, ...blank,
      },
      {
        id: "0:2", index: 2, lane: 67, beat: 3, loopIndex: 0, time: 11.5,
        accompaniment: true, hand: "R", duration: 0, endTime: 11.5, ...blank,
      },
      {
        id: "1:0", index: 0, lane: 48, beat: 0, loopIndex: 1, time: 12,
        accompaniment: false, hand: "L", duration: 0, endTime: 12, ...blank,
      },
      {
        id: "1:1", index: 1, lane: 64, beat: 1.5, loopIndex: 1, time: 12.75,
        accompaniment: false, duration: 2, endTime: 13.75, ...blank,
      },
    ]);
    expect("hand" in preview[1]).toBe(false);
  });
});
