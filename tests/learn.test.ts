import { describe, it, expect } from "vitest";
import {
  LEARN_MAX_BEAT,
  LEARN_MIN_SCALE,
  LEARN_SCALES,
  LIT_GAP_BEATS,
  LIT_MIN_BEATS,
  NoteByNote,
  learnLines,
  learnScale,
  onsetsOf,
  scrollToShow,
  soundingAt,
  squeezed,
  stillSpacing,
} from "../src/engine/learn";
import { LINE_END_BARLINE_W, LINE_START_INSET } from "../src/engine/page-layout";
import type { TargetNote } from "../src/engine/scoring";

const note = (lane: number, beat: number, written = 0.5, extra: Partial<TargetNote> = {}): TargetNote => ({
  lane,
  beat,
  duration: 0,
  written,
  ...extra,
});

describe("what NOTE BY NOTE waits for", () => {
  // The G bar of the left hand under a greyed right hand: G3, then B3 and D4
  // together, then G3 again — and the right hand's G4 on every beat.
  const BAR = [
    note(55, 0),
    note(67, 0, 0.5, { accompaniment: true, hand: "R" }),
    note(62, 0.5),
    note(59, 0.5),
    note(67, 1, 0.5, { accompaniment: true, hand: "R" }),
    note(55, 1),
  ];

  it("groups the notes struck together, in time order, low to high", () => {
    expect(onsetsOf(BAR).map((o) => [o.beat, o.lanes])).toEqual([
      [0, [55]],
      [0.5, [59, 62]],
      [1, [55]],
    ]);
  });

  it("never waits for the other hand, which the app plays", () => {
    expect(onsetsOf(BAR).flatMap((o) => o.lanes)).not.toContain(67);
  });

  it("says which notes of the pattern each onset is, for the rings", () => {
    expect(onsetsOf(BAR).map((o) => o.notes)).toEqual([[0], [3, 2], [5]]);
  });

  it("names a key once where an onset doubles it", () => {
    expect(onsetsOf([note(60, 0), note(60, 0), note(64, 0)])[0]).toMatchObject({ lanes: [60, 64], notes: [0, 1, 2] });
  });

  it("moves on once every key of the onset is struck, in any order", () => {
    const walk = new NoteByNote(onsetsOf(BAR));
    expect(walk.strike(55)).toBe(true);
    expect(walk.index).toBe(1);
    expect(walk.strike(62)).toBe(false);
    expect(walk.index).toBe(1);
    expect(walk.strike(59)).toBe(true);
    expect(walk.current?.lanes).toEqual([55]);
  });

  it("waits through a wrong key, and through the same key of a chord twice", () => {
    const walk = new NoteByNote(onsetsOf(BAR));
    walk.strike(55);
    expect(walk.strike(30)).toBe(false);
    expect(walk.strike(59)).toBe(false);
    expect(walk.strike(59)).toBe(false);
    expect(walk.index).toBe(1);
    expect(walk.strike(62)).toBe(true);
  });

  it("starts the pattern again after its last onset, as a run goes round", () => {
    const walk = new NoteByNote(onsetsOf(BAR));
    for (const lanes of [[55], [59, 62], [55]]) for (const l of lanes) walk.strike(l);
    expect(walk.index).toBe(0);
    expect(walk.current?.beat).toBe(0);
  });

  it("wants every key of an onset struck for that onset, not carried over from the last", () => {
    // G3 with B3, then G3 with D4: the G belongs to both.
    const walk = new NoteByNote(onsetsOf([note(55, 0), note(59, 0), note(55, 1), note(62, 1)]));
    walk.strike(55);
    expect(walk.strike(59)).toBe(true);
    // The D alone does not finish the second: its G has not been struck yet.
    expect(walk.strike(62)).toBe(false);
    expect(walk.index).toBe(1);
    expect(walk.strike(55)).toBe(true);
  });

  it("has nothing to wait for in a step with nothing to play", () => {
    const walk = new NoteByNote(onsetsOf([note(67, 0, 0.5, { accompaniment: true })]));
    expect(walk.current).toBeNull();
    expect(walk.strike(67)).toBe(false);
  });
});

describe("the keys lit while LISTEN plays", () => {
  it("lights both hands, the greyed one too, low to high", () => {
    const t = [note(67, 0, 1, { accompaniment: true }), note(55, 0, 1), note(43, 0, 1)];
    expect(soundingAt(t, 0.5)).toEqual([43, 55, 67]);
  });

  it("goes dark just before a note ends, so a repeated key blinks between strikes", () => {
    const t = [note(60, 0, 0.5), note(60, 0.5, 0.5)];
    expect(soundingAt(t, 0.5 - LIT_GAP_BEATS / 2)).toEqual([]);
    expect(soundingAt(t, 0.5)).toEqual([60]);
  });

  it("keeps a staccato note lit long enough to see which key it was", () => {
    const t = [note(60, 0, 0.05)];
    expect(soundingAt(t, LIT_MIN_BEATS - LIT_GAP_BEATS - 0.01)).toEqual([60]);
    expect(soundingAt(t, LIT_MIN_BEATS)).toEqual([]);
  });

  it("names a key once, however many notes are sounding on it", () => {
    // The same C in both hands, one held under the other.
    const t = [note(60, 0, 2), note(60, 1, 1, { accompaniment: true })];
    expect(soundingAt(t, 1.2)).toEqual([60]);
  });

  it("lights nothing before a note is struck", () => {
    expect(soundingAt([note(60, 1)], 0.99)).toEqual([]);
  });
});

describe("how a step is set on its pane", () => {
  const leads = () => ({ start: 29.8, end: 29.8 });
  const base = { beatsPerBar: 4, natural: 68, headerFirst: 181, header: 157, leads };
  /** The room a one-line step's beats are spread over. */
  const roomOf = (contentW: number) => contentW - LINE_END_BARLINE_W / 2 - (181 - LINE_START_INSET);

  it("justifies a step of one line across the whole pane, not a quarter of it", () => {
    const [only] = learnLines({ ...base, bars: 1, contentW: 900 });
    expect(only).toMatchObject({ bars: 1, ragged: false, indent: 0 });
    expect(29.8 + 4 * only.beatPx - 29.8).toBeCloseTo(roomOf(900), 6);
  });

  it("holds a short step at its widest spacing and stands it centred past that", () => {
    const [only] = learnLines({ ...base, bars: 1, contentW: 2000 });
    expect(only.beatPx).toBe(LEARN_MAX_BEAT);
    const used = 4 * LEARN_MAX_BEAT;
    expect(only.indent).toBeCloseTo((roomOf(2000) - used) / 2, 6);
  });

  it("sets a longer step in lines, as a page does", () => {
    const lines = learnLines({ ...base, bars: 8, contentW: 1100 });
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((l) => l.indent === 0)).toBe(true);
  });

  it("calls a setting squeezed only where a bar is closed up past its natural spacing", () => {
    const wide = learnLines({ ...base, bars: 1, contentW: 900 });
    const narrow = learnLines({ ...base, bars: 1, contentW: 300 });
    expect(squeezed(wide, 68)).toBe(false);
    expect(squeezed(narrow, 68)).toBe(true);
    // Set at exactly its natural spacing, a line is not closed up.
    expect(squeezed([{ ...wide[0], beatPx: 68 }], 68)).toBe(false);
  });

  /** A step `h` staff units tall that closes up below `fit` (a pane `fit` times one bar's width). */
  const step = (h: number, fit = 0) => ({
    heightAt: () => h,
    squeezedAt: (s: number) => s > fit + 1e-9 && fit > 0,
  });

  it("writes a short step large, where all of it fits", () => {
    expect(learnScale({ ...step(300), room: 500 })).toEqual({ scale: LEARN_SCALES[0], scrolls: false });
  });

  it("drops to the sheet's own size when the large one would not fit, and scrolls past that", () => {
    expect(learnScale({ ...step(450), room: 500 })).toEqual({ scale: 1, scrolls: false });
    expect(learnScale({ ...step(900), room: 500 })).toEqual({ scale: 1, scrolls: true });
  });

  it("writes a bar smaller, never crushed, in a pane too narrow for it", () => {
    // The results and the steps both up at the window's floor.
    const { scale, scrolls } = learnScale({ ...step(300, 0.63), room: 500 });
    expect(scale).toBeLessThanOrEqual(0.63);
    expect(scale).toBeGreaterThan(0.62);
    expect(scrolls).toBe(false);
  });

  it("goes no smaller than its floor, however narrow the pane", () => {
    expect(learnScale({ ...step(300, 0.2), room: 500 }).scale).toBe(LEARN_MIN_SCALE);
  });

  it("keeps the large size off a pane too narrow for it, though it would fit the height", () => {
    expect(learnScale({ ...step(300, 1.1), room: 500 })).toEqual({ scale: 1, scrolls: false });
  });
});

describe("a still roll page", () => {
  it("spreads a step over the room", () => {
    expect(stillSpacing(800, 4, 30, 220)).toEqual({ beatPx: 200, offset: 0, length: 800 });
  });

  it("is never closer than the scrolling roll, and scrolls instead", () => {
    const s = stillSpacing(800, 64, 30, 220);
    expect(s.beatPx).toBe(30);
    expect(s.length).toBeGreaterThan(800);
  });

  it("stands a short step centred past its widest spacing", () => {
    expect(stillSpacing(1000, 4, 30, 220)).toEqual({ beatPx: 220, offset: 60, length: 880 });
  });
});

describe("following the line being played", () => {
  it("moves as little as it can", () => {
    expect(scrollToShow(0, 300, 100, 200, 1000)).toBe(0);
    expect(scrollToShow(0, 300, 350, 420, 1000)).toBe(120);
    expect(scrollToShow(500, 300, 350, 420, 1000)).toBe(350);
  });

  it("shows the start of a stretch longer than the view, and never leaves the step", () => {
    expect(scrollToShow(0, 300, 400, 800, 1000)).toBe(400);
    expect(scrollToShow(0, 300, 950, 1300, 1000)).toBe(950);
    expect(scrollToShow(0, 300, 1100, 1500, 1000)).toBe(1000);
  });
});
