import { describe, it, expect } from "vitest";
import {
  LEARN_MAX_BEAT,
  LEARN_MIN_SCALE,
  LEARN_SCALES,
  LIT_GAP_BEATS,
  LIT_MIN_BEATS,
  NoteByNote,
  learnLines,
  learnPlayheadX,
  learnPrintedLines,
  learnScale,
  onsetsOf,
  scrollToShow,
  soundingAt,
  squeezed,
  stillSpacing,
} from "../src/engine/learn";
import {
  LINE_END_BARLINE_W,
  LINE_START_INSET,
  PRINT_SPACE,
  printedPlayheadX,
  setPrintedLines,
  type PrintBarline,
  type PrintColumn,
} from "../src/engine/page-layout";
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

/**
 * A step written out in PAGE with the page's spacing AS PRINTED: the lines
 * `learnLines` set, the notes moved along them as a page moves them.
 */
describe("a step set as printed", () => {
  const HEAD = 9.876;
  const BARLINE: PrintBarline = {
    width: 1.8,
    headClear: 1.23 * PRINT_SPACE,
    accidentalClear: 0.34 * PRINT_SPACE,
    plainHead: HEAD,
  };
  const plain = (at: number): PrintColumn => ({ at, head: HEAD, accidental: 0, right: HEAD });
  /** Quaver, crotchet, quaver, then four quavers: the montuno's own figure. */
  const montuno = [0, 0.5, 1.5, 2, 2.5, 3, 3.5].map(plain);
  const leads = () => ({ start: 29.8, end: 29.8 });
  const base = { beatsPerBar: 4, natural: 68, headerFirst: 181, header: 157, leads };
  const print = { beatsPerBar: 4, pace: 0.5, columns: () => montuno, barline: BARLINE };
  /** Where a line spaced by time closes: its first beat, its beats, less the lead before the next bar. */
  const closeByTime = (l: { header: number; bars: number; beatPx: number }) =>
    l.header - LINE_START_INSET + 29.8 + l.bars * 4 * l.beatPx - 29.8;

  it("keeps the lines spacing by time set: the same bars on each", () => {
    const lines = learnLines({ ...base, bars: 10, contentW: 1100 });
    const printed = learnPrintedLines({ ...print, lines, contentW: 1100 });
    expect(printed.map((l) => [l.start, l.end])).toEqual(
      lines.map((l) => [l.firstBar * 4, (l.firstBar + l.bars) * 4]),
    );
  });

  it("fills the pane on every full line, and leaves a short last one ragged", () => {
    const lines = learnLines({ ...base, bars: 10, contentW: 1100 });
    expect(lines.map((l) => l.bars)).toEqual([3, 3, 3, 1]);
    const printed = learnPrintedLines({ ...print, lines, contentW: 1100 });
    for (const [i, l] of printed.slice(0, 3).entries()) {
      expect(l.barX[0]).toBeCloseTo(lines[i].header - LINE_START_INSET, 9);
      expect(l.barX[l.barX.length - 1]).toBeCloseTo(1100 - LINE_END_BARLINE_W / 2, 4);
    }
    const last = printed[3];
    expect(last.stretch).toBeCloseTo(printed[1].stretch, 9);
    expect(last.barX[1]).toBeLessThan(1100 / 2);
  });

  it("closes a step of one line where spacing by time closes it", () => {
    const lines = learnLines({ ...base, bars: 1, contentW: 900 });
    const [only] = learnPrintedLines({ ...print, lines, contentW: 900 });
    expect(only.barX[1]).toBeCloseTo(closeByTime(lines[0]), 4);
    expect(only.barX[1]).toBeCloseTo(900 - LINE_END_BARLINE_W / 2, 4);
  });

  it("keeps a short step held at its widest spacing as wide as it was, and where it was", () => {
    // Past the widest spacing the line stops growing and stands centred; set
    // as printed it is the same width, so the same indent still centres it.
    const lines = learnLines({ ...base, bars: 1, contentW: 2000 });
    expect(lines[0].indent).toBeGreaterThan(0);
    const [only] = learnPrintedLines({ ...print, lines, contentW: 2000 });
    expect(only.barX[0]).toBeCloseTo(181 - LINE_START_INSET, 9);
    expect(only.barX[1]).toBeCloseTo(closeByTime(lines[0]), 4);
  });

  it("gives the crotchet less than twice a quaver's room, where time gives it twice", () => {
    const lines = learnLines({ ...base, bars: 1, contentW: 900 });
    const [only] = learnPrintedLines({ ...print, lines, contentW: 900 });
    const x = only.knots.map((k) => k.x);
    const quaver = x[1] - x[0];
    const crotchet = x[2] - x[1];
    expect(crotchet / quaver).toBeCloseTo(1.5, 6);
  });

  it("keeps the last note clear of the repeat sign's dots", () => {
    // A step usually ends on a short line, set at the full lines' own
    // stretch: there the last quaver's own room does not reach past the dots.
    const lines = learnLines({ ...base, bars: 10, contentW: 1100 });
    const DOTS = 13.1;
    const need = HEAD + 0.45 * PRINT_SPACE + DOTS;
    const tail = (set: ReturnType<typeof learnPrintedLines>) => {
      const last = set[set.length - 1];
      return last.barX[last.barX.length - 1] - last.knots[last.knots.length - 1].x;
    };
    expect(tail(learnPrintedLines({ ...print, lines, contentW: 1100 }))).toBeLessThan(need);
    expect(tail(learnPrintedLines({ ...print, lines, contentW: 1100, endInk: DOTS }))).toBeGreaterThanOrEqual(
      need - 1e-9,
    );
  });

  it("closes a line up to the pane's edge where its ink alone is wider than the pane", () => {
    // An accidental before every quaver: by time each note is on its beat
    // whatever it carries, so the bar fits; printed, the ink alone overruns.
    const sharp = (at: number): PrintColumn => ({ at, head: HEAD, accidental: 23.4, right: HEAD });
    const crowded = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map(sharp);
    const o = { ...print, columns: () => crowded };
    const lines = learnLines({ ...base, bars: 2, contentW: 460 });
    expect(lines.map((l) => l.bars)).toEqual([1, 1]);
    const edge = 460 - LINE_END_BARLINE_W / 2;
    // The page's own setting runs past it, at no stretch at all.
    const page = setPrintedLines({ ...o, lines, contentW: 460 });
    expect(page[0].stretch).toBe(0);
    expect(page[0].barX[1]).toBeGreaterThan(edge + 20);

    const set = learnPrintedLines({ ...o, lines, contentW: 460, endInk: 13.1 });
    for (const [i, l] of set.entries()) {
      expect(l.barX[0]).toBeCloseTo(lines[i].header - LINE_START_INSET, 9);
      expect(l.barX[1]).toBeCloseTo(edge, 9);
      // Still the line as printed: every place nearer the first barline by one share.
      const share = (l.barX[1] - l.barX[0]) / (page[i].barX[1] - page[i].barX[0]);
      if (i === 0) {
        expect(share).toBeLessThan(1);
        l.knots.forEach((k, j) =>
          expect(k.x - l.barX[0]).toBeCloseTo((page[i].knots[j].x - page[i].barX[0]) * share, 9),
        );
      }
      for (let j = 1; j < l.knots.length; j++) expect(l.knots[j].x).toBeGreaterThan(l.knots[j - 1].x);
      // And the playhead ends on the barline that is drawn.
      expect(printedPlayheadX(l, l.end)).toBeCloseTo(edge, 9);
    }
  });

  it("closes a short step up to its own centred width, not the pane's", () => {
    // One bar of sixteenths, a sharp before each, in a pane wide enough that
    // the step is held at its widest spacing and stands in the middle. Its
    // ink alone is wider than that; the room either side is not its room.
    const sharp = (at: number): PrintColumn => ({ at, head: HEAD, accidental: 40, right: HEAD });
    const crowded = Array.from({ length: 16 }, (_, i) => sharp(i / 4));
    const lines = learnLines({ ...base, bars: 1, contentW: 2000 });
    expect(lines[0].indent).toBeGreaterThan(100);
    const own = 2000 - 2 * lines[0].indent;
    const o = { ...print, pace: 0.25, columns: () => crowded };
    expect(setPrintedLines({ ...o, lines, contentW: own })[0].barX[1]).toBeGreaterThan(own);
    const [set] = learnPrintedLines({ ...o, lines, contentW: 2000 });
    expect(set.barX[1]).toBeCloseTo(own - LINE_END_BARLINE_W / 2, 9);
    expect(set.barX[1]).toBeCloseTo(closeByTime(lines[0]), 6);
  });

  it("sets a short step in its own centred width, as the page would set a line that wide", () => {
    // The same one bar with nothing crowding it: held at its widest spacing
    // by time, it is justified to that width as printed and to no more. Set
    // in the pane's whole width and then closed up, its ink would be squeezed
    // with its rooms, which is another line.
    const lines = learnLines({ ...base, bars: 1, contentW: 2000 });
    const own = 2000 - 2 * lines[0].indent;
    expect(own).toBeLessThan(1900);
    const set = learnPrintedLines({ ...print, lines, contentW: 2000 });
    expect(set).toEqual(setPrintedLines({ ...print, lines, contentW: own }));
    expect(set[0].stretch).toBeGreaterThan(0);
    expect(set[0].barX[1]).toBeCloseTo(own - LINE_END_BARLINE_W / 2, 6);
  });

  it("leaves a line that fits exactly as the page sets it", () => {
    const lines = learnLines({ ...base, bars: 10, contentW: 1100 });
    expect(learnPrintedLines({ ...print, lines, contentW: 1100 })).toEqual(
      setPrintedLines({ ...print, lines, contentW: 1100 }),
    );
  });
});

/** LISTEN's playhead, and where NOTE BY NOTE's stands on the onset it waits for. */
describe("the playhead on a step written out", () => {
  it("runs at a steady speed along a line spaced by time, and stops at its closing barline", () => {
    const line = { start: 8, x0: 200, beatPx: 50, endX: 590 };
    expect(learnPlayheadX(line, 8)).toBe(200);
    expect(learnPlayheadX(line, 10)).toBe(300);
    expect(learnPlayheadX(line, 12) - learnPlayheadX(line, 10)).toBe(learnPlayheadX(line, 10) - learnPlayheadX(line, 8));
    // The line's eight beats end at 600; the barline before the next bar's note is at 590.
    expect(learnPlayheadX(line, 16)).toBe(590);
  });

  it("keeps pace with the notes on a line set as printed: on each as it is due", () => {
    const printed = {
      start: 8,
      end: 12,
      stretch: 1,
      barX: [180, 420],
      knots: [
        { beat: 8, x: 210 },
        { beat: 8.5, x: 250 },
        { beat: 9.5, x: 310 },
        { beat: 10, x: 350 },
      ],
    };
    // What the line says of time is ignored: the notes are not where their beats are.
    const line = { start: 8, x0: 210, beatPx: 52.5, endX: 420, printed };
    for (const k of printed.knots) expect(learnPlayheadX(line, k.beat)).toBeCloseTo(k.x, 9);
    expect(learnPlayheadX(line, 9.5)).not.toBeCloseTo(210 + 1.5 * 52.5, 0);
    // Waiting on the first note before it is due, resting on the barline after the last.
    expect(learnPlayheadX(line, 7)).toBe(210);
    expect(learnPlayheadX(line, 12)).toBe(420);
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
