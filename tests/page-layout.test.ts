import { describe, expect, it } from "vitest";
import {
  LINE_END_BARLINE_W,
  LINE_GAP_MAX,
  LINE_GAP_MIN,
  MAX_BARS_PER_LINE,
  PAGE_CONTENT_W,
  PAGE_H,
  PAGE_MARGIN_BOTTOM,
  PAGE_MARGIN_TOP,
  PAGE_TITLE_BLOCK,
  PAGE_W,
  PRINT_EMPTY_BAR,
  PRINT_SPACE,
  PRINT_TIE_AIR,
  type LineSet,
  type PrintBarline,
  type PrintColumn,
  type PrintedLine,
  barColumns,
  neighbourTies,
  barsPerLine,
  breakLines,
  fitSpread,
  indexAt,
  justify,
  lineTops,
  loopSpread,
  packPages,
  printedBar,
  printedPlayheadX,
  printedRoom,
  printedStretch,
  printedWidth,
  printedX,
  setLines,
  setPrintedLines,
  sideOf,
  spreadPages,
} from "@/engine/page-layout";

/**
 * The page view's layout, read as the design draws it (turn 12): El Día de
 * Mi Suerte — 119 bars of quavers, four to a line, five lines to a page, six
 * pages — and the page turns of 12a and 12b.
 */
describe("the page", () => {
  it("is A4, with the design's text block", () => {
    expect(PAGE_W).toBe(PAGE_CONTENT_W + 2 * 96);
    expect(PAGE_H / PAGE_W).toBeCloseTo(Math.SQRT2, 10);
  });
});

describe("bars to a line", () => {
  // The room after the first line's header, as the Lavoe's measures it.
  const room = 1088;

  it("sets four bars of quavers, as the design does", () => {
    // Two staff spaces a quaver: 68 pixels a beat.
    expect(barsPerLine(4, 68, room)).toBe(4);
  });

  it("never sets more than four, however sparse the music", () => {
    expect(barsPerLine(4, 17, room)).toBe(MAX_BARS_PER_LINE);
    expect(barsPerLine(3, 34, room)).toBe(4);
  });

  it("sets fewer where the closest notes need more room", () => {
    // Semiquavers: 136 a beat, so two bars of 4/4 fill the line exactly.
    expect(barsPerLine(4, 136, room)).toBe(2);
    // Triplet quavers: 102 a beat — three bars would overrun.
    expect(barsPerLine(4, 102, room)).toBe(2);
  });

  it("sets one bar at the least, even one that cannot fit", () => {
    expect(barsPerLine(4, 600, room)).toBe(1);
  });

  it("cuts the run into lines, the last taking what is left", () => {
    const lines = breakLines(119, 4);
    expect(lines).toHaveLength(30);
    expect(lines[0]).toEqual({ firstBar: 0, bars: 4 });
    expect(lines[29]).toEqual({ firstBar: 116, bars: 3 });
    expect(breakLines(8, 4)).toEqual([
      { firstBar: 0, bars: 4 },
      { firstBar: 4, bars: 4 },
    ]);
  });
});

describe("justifying a line", () => {
  it("fills the room exactly when the leads do not move", () => {
    const px = justify(16, 1100, () => ({ start: 30, end: 18 }), 68);
    // From the hidden barline: the start lead, sixteen beats, back by the end lead.
    expect(30 + 16 * px - 18).toBeCloseTo(1100, 6);
  });

  it("settles when the leads depend on the spacing", () => {
    // A barline squeezed by tight music stands nearer its note.
    const leads = (px: number) => ({ start: 30, end: Math.min(30, px * 0.4) });
    const px = justify(16, 1100, leads, 50);
    expect(30 + 16 * px - leads(px).end).toBeCloseTo(1100, 2);
  });

  const leads = () => ({ start: 29.8, end: 29.8 });

  it("justifies every full line to the page's width", () => {
    const lines = setLines({ bars: 12, beatsPerBar: 4, natural: 68, headerFirst: 181, header: 157, leads });
    expect(lines.map((l) => l.bars)).toEqual([4, 4, 4]);
    for (const l of lines) {
      // The closing barline's centre, from the hidden first barline.
      const end = l.header - 2 + 29.8 + 16 * l.beatPx - 29.8;
      expect(end + 0.9).toBeCloseTo(PAGE_CONTENT_W, 6);
      expect(l.ragged).toBe(false);
    }
    // Only the first line carries the metre, so it has less room for its bars.
    expect(lines[0].metre).toBe(true);
    expect(lines[1].metre).toBe(false);
    expect(lines[0].beatPx).toBeLessThan(lines[1].beatPx);
  });

  it("leaves a short last line ragged, at the full lines' spacing", () => {
    const lines = setLines({ bars: 19, beatsPerBar: 4, natural: 68, headerFirst: 181, header: 157, leads });
    const last = lines[lines.length - 1];
    expect(last.bars).toBe(3);
    expect(last.ragged).toBe(true);
    // The middle of the full lines' spacings: a line after the first, whose
    // metre leaves its bars a little less room.
    expect(last.beatPx).toBeCloseTo(lines[1].beatPx, 6);
    expect(last.beatPx).not.toBeCloseTo(lines[0].beatPx, 2);
  });

  it("sets a lesson shorter than a line as a full line would be", () => {
    const [only] = setLines({ bars: 2, beatsPerBar: 4, natural: 34, headerFirst: 181, header: 157, leads });
    expect(only.bars).toBe(2);
    expect(only.ragged).toBe(true);
    // Sixteen beats' share of the room, not the music's tight minimum.
    expect(only.beatPx).toBeGreaterThan(60);
  });
});

describe("lines onto pages", () => {
  const room = PAGE_H - PAGE_MARGIN_TOP - PAGE_MARGIN_BOTTOM;

  it("puts five of the Lavoe's lines on each page, the first under its title", () => {
    const heights = new Array(30).fill(283);
    const pages = packPages(heights, room - PAGE_TITLE_BLOCK, room);
    expect(pages.map((p) => p.length)).toEqual([5, 5, 5, 5, 5, 5]);
    expect(pages[1][0]).toBe(5);
  });

  it("gives a tall line the room it needs, and one alone a page of its own", () => {
    const pages = packPages([300, 300, 3000, 300], 1000, 1000);
    expect(pages).toEqual([[0, 1], [2], [3]]);
  });

  it("keeps at least two staff spaces between lines", () => {
    const heights = [400, 400, 400];
    // Exactly room for three with the least gap between them, and no more.
    expect(packPages(heights, 1200 + 2 * LINE_GAP_MIN, 2000)).toEqual([[0, 1, 2]]);
    expect(packPages(heights, 1200 + 2 * LINE_GAP_MIN - 1, 2000)).toEqual([[0, 1], [2]]);
  });

  it("spreads a page's lines to fill it, up to six spaces apart", () => {
    const tops = lineTops([280, 280, 280], 100, 1100);
    // (1000 - 840) / 2 = 80 between them.
    expect(tops).toEqual([100, 460, 820]);
    // A short last page keeps its lines together at the top.
    const few = lineTops([280, 280], 100, 2000);
    expect(few[1] - few[0] - 280).toBe(LINE_GAP_MAX);
    expect(lineTops([280], 100, 2000)).toEqual([100]);
  });
});

describe("turning pages", () => {
  it("keeps pages on their sides: even left, odd right", () => {
    expect(sideOf(0)).toBe(0);
    expect(sideOf(1)).toBe(1);
    expect(sideOf(4)).toBe(0);
  });

  it("turns one side at a time, one line after reaching a page — 12a, then 12b", () => {
    const desk = (page: number, line: number) => {
      const up = spreadPages(page, line, 6);
      const out: (number | null)[] = [null, null];
      for (const p of up) out[sideOf(p)] = p + 1;
      return out.join("|");
    };
    expect(desk(0, 0)).toBe("1|2");
    expect(desk(0, 4)).toBe("1|2");
    // Arriving on page 2, page 1 stays for its first line...
    expect(desk(1, 0)).toBe("1|2");
    // ...then page 3 takes its place (12b).
    expect(desk(1, 1)).toBe("3|2");
    expect(desk(2, 0)).toBe("3|2");
    expect(desk(2, 1)).toBe("3|4");
    // The last page keeps the one before it.
    expect(desk(5, 3)).toBe("5|6");
  });

  it("shows a one-page run alone", () => {
    expect(spreadPages(0, 0, 1)).toEqual([0]);
  });

  it("holds the pages still while a region loops on them", () => {
    // Bars 9 to 16 of the Lavoe: lines 3 and 4 of page 1 (12e).
    expect(loopSpread(0, 0, 2, 6)).toEqual([0, 1]);
    // Across two pages that face each other.
    expect(loopSpread(2, 3, 4, 6)).toEqual([2, 3]);
    // Across a turn: page 2's last line and page 3's first.
    expect(loopSpread(1, 2, 4, 6)).toEqual([1, 2]);
    // Starting on the first line of a page keeps the page before.
    expect(loopSpread(3, 3, 0, 6)).toEqual([3, 2]);
    // Longer than a desk: the pages follow the playhead.
    expect(loopSpread(0, 2, 0, 6)).toBeNull();
  });

  it("finds the line a beat is on", () => {
    const starts = [0, 16, 32, 48];
    expect(indexAt(starts, 0)).toBe(0);
    expect(indexAt(starts, 15.99)).toBe(0);
    expect(indexAt(starts, 16)).toBe(1);
    expect(indexAt(starts, 100)).toBe(3);
    expect(indexAt(starts, -4)).toBe(0);
  });
});

describe("fitting the desk", () => {
  it("fits two pages to the window's height, as 12a does", () => {
    // 1440 x 900: the stage under the bar and the strip.
    const { scale, boxes } = fitSpread(1428, 817, 12, 18);
    expect(PAGE_H * scale).toBeCloseTo(817 - 24, 6);
    expect(boxes[0].y).toBeCloseTo(12, 6);
    expect(boxes[1].x - (boxes[0].x + boxes[0].w)).toBeCloseTo(18, 6);
    // Centred across the desk.
    expect(boxes[0].x).toBeCloseTo(1428 - (boxes[1].x + boxes[1].w), 6);
  });

  it("fits them to the width when the window is wide and short", () => {
    const { scale, boxes } = fitSpread(600, 900, 10, 14);
    expect(2 * PAGE_W * scale + 14).toBeCloseTo(600 - 20, 6);
    // Centred down the desk.
    expect(boxes[0].y).toBeCloseTo((900 - PAGE_H * scale) / 2, 6);
  });
});

/**
 * A page spaced as printed (turn 13, 13b–13d): each note's room grows by a
 * staff space each time its length doubles, ink always gets its room, each
 * full line fills the page, and the playhead is on every note as it is due.
 * The ink is the engraver's for a plain notehead: 9.88 either side of its
 * beat, which is what `SheetStaff` measures off the font.
 */
const HEAD = 9.876;
const BARLINE: PrintBarline = {
  width: 1.8,
  headClear: 1.23 * PRINT_SPACE,
  accidentalClear: 0.34 * PRINT_SPACE,
  plainHead: HEAD,
};
const plain = (at: number): PrintColumn => ({ at, head: HEAD, accidental: 0, right: HEAD });
/** A bar of the montuno's figure: quaver, crotchet, quaver, then four quavers. */
const montuno = [0, 0.5, 1.5, 2, 2.5, 3, 3.5].map(plain);
const quavers = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map(plain);

describe("a note's room, as printed", () => {
  it("is two staff spaces at the lesson's pace, as on the sheet", () => {
    expect(printedRoom(0.5, 0.5)).toBeCloseTo(2 * PRINT_SPACE, 9);
  });

  it("grows by a space each time the length doubles, not in proportion", () => {
    // Among quavers a crotchet gets one and a half times a quaver's room and
    // a minim twice, where time gives them two and four times.
    expect(printedRoom(1, 0.5) / printedRoom(0.5, 0.5)).toBeCloseTo(1.5, 9);
    expect(printedRoom(2, 0.5) / printedRoom(0.5, 0.5)).toBeCloseTo(2, 9);
    expect(printedRoom(0.25, 0.5)).toBeCloseTo(PRINT_SPACE, 9);
  });

  it("never falls under the floor, however short the note", () => {
    expect(printedRoom(1 / 64, 0.5)).toBeCloseTo(0.6 * PRINT_SPACE, 9);
  });
});

describe("a bar, as printed", () => {
  it("gives a crotchet more room than a quaver, and less than twice", () => {
    const bar = printedBar(montuno, 4, 0.5, 1, BARLINE);
    const gaps = bar.x.slice(1).map((x, i) => x - bar.x[i]);
    expect(gaps[0]).toBeCloseTo(2 * PRINT_SPACE, 9); // the quaver
    expect(gaps[1]).toBeCloseTo(3 * PRINT_SPACE, 9); // the crotchet
    for (const g of gaps.slice(2)) expect(g).toBeCloseTo(2 * PRINT_SPACE, 9);
  });

  it("keeps the first note the sheet's distance from its barline", () => {
    const bar = printedBar(quavers, 4, 0.5, 1, BARLINE);
    expect(bar.x[0]).toBeCloseTo(0.9 + HEAD + 1.23 * PRINT_SPACE, 9);
    const sharp = printedBar([{ at: 0, head: HEAD, accidental: 30, right: HEAD }], 4, 0.5, 1, BARLINE);
    expect(sharp.x[0]).toBeCloseTo(0.9 + 30 + 0.34 * PRINT_SPACE, 9);
  });

  it("never sets two columns closer than their ink, however tight", () => {
    const wide: PrintColumn[] = [
      { at: 0, head: HEAD, accidental: 0, right: 26 }, // a dotted note
      { at: 0.25, head: HEAD, accidental: 24, right: HEAD }, // a sharp
    ];
    const bar = printedBar(wide, 4, 0.5, 0, BARLINE);
    expect(bar.x[1] - bar.x[0]).toBeCloseTo(26 + 24 + 0.35 * PRINT_SPACE, 9);
  });

  it("puts every downbeat somewhere, drawn on or not", () => {
    const late = printedBar([plain(1), plain(2)], 4, 0.5, 1, BARLINE);
    expect(late.at).toEqual([0, 1, 2]);
    expect(late.x[0]).toBeCloseTo(0.9 + HEAD + 1.23 * PRINT_SPACE, 9);
    const empty = printedBar([], 4, 0.5, 1, BARLINE);
    expect(empty.at).toEqual([0]);
    expect(empty.width).toBeGreaterThanOrEqual(PRINT_EMPTY_BAR * PRINT_SPACE);
  });

  it("stretches the rooms and not the clearances", () => {
    const a = printedBar(quavers, 4, 0.5, 1, BARLINE);
    const b = printedBar(quavers, 4, 0.5, 1.25, BARLINE);
    expect(b.x[0]).toBeCloseTo(a.x[0], 9);
    expect(b.x[1] - b.x[0]).toBeCloseTo(1.25 * (a.x[1] - a.x[0]), 9);
  });

  it("keeps its last note clear of an end repeat's dots, which stand before the barline", () => {
    // The dots reach 13 before the line's centre. Set tight, the last quaver
    // would stand 18.4 before it and its head run into them.
    const DOTS = 13;
    const last = (bar: { width: number; x: number[] }) => bar.width - bar.x[bar.x.length - 1];
    const tight = printedBar(quavers, 4, 0.5, 0, BARLINE, DOTS);
    expect(last(tight)).toBeCloseTo(HEAD + 0.45 * PRINT_SPACE + DOTS, 9);
    // Where the note's own room already clears them, nothing moves.
    const loose = printedBar(quavers, 4, 0.5, 3, BARLINE, DOTS);
    expect(last(loose)).toBeCloseTo(last(printedBar(quavers, 4, 0.5, 3, BARLINE)), 9);
    // And a bar with no dots is as it was.
    expect(last(printedBar(quavers, 4, 0.5, 0, BARLINE))).toBeCloseTo(HEAD + 0.45 * PRINT_SPACE + 0.9, 9);
  });

  it("keeps an empty bar five spaces wide for its rest, however tight the line", () => {
    // Set tight, the room four beats ask for shrinks to nothing; the whole
    // rest still needs somewhere to stand.
    expect(printedBar([], 4, 0.5, 0, BARLINE).width).toBeCloseTo(5 * PRINT_SPACE, 9);
    expect(printedBar([], 4, 0.5, 0.5, BARLINE).width).toBeCloseTo(5 * PRINT_SPACE, 9);
    // Loose, it is as wide as its four beats.
    expect(printedBar([], 4, 0.5, 2, BARLINE).width).toBeCloseTo(2 * printedRoom(4, 0.5), 9);
  });

  it("stands the closing barline 0.6 of the last note's room after it, the rest being the next bar's", () => {
    const last = (bar: { width: number; x: number[] }) => bar.width - bar.x[bar.x.length - 1];
    // A quaver's two spaces, stretched by three: 0.6 of that is before the line.
    expect(last(printedBar(quavers, 4, 0.5, 3, BARLINE))).toBeCloseTo(0.6 * 3 * 2 * PRINT_SPACE, 9);
    // A crotchet's three spaces likewise, whatever stands before it.
    expect(last(printedBar([plain(0), plain(3)], 4, 0.5, 3, BARLINE))).toBeCloseTo(0.6 * 3 * 3 * PRINT_SPACE, 9);
  });

  it("leaves out a column that is not in the bar", () => {
    const own = printedBar(quavers, 4, 0.5, 1, BARLINE);
    // The bar before's last quaver, and a column on the next barline, which
    // is where `barColumns` puts one past the pattern's end.
    const strays = printedBar([plain(-0.5), ...quavers, plain(4)], 4, 0.5, 1, BARLINE);
    expect(strays.at).toEqual(own.at);
    expect(strays.x).toEqual(own.x);
    expect(strays.width).toBe(own.width);
    // A bar of nothing but strays is an empty bar.
    expect(printedBar([plain(4), plain(5.5)], 4, 0.5, 1, BARLINE)).toEqual(printedBar([], 4, 0.5, 1, BARLINE));
    // A downbeat a hair early is still this bar's downbeat, ink and all.
    const sharp = { at: -1e-12, head: HEAD, accidental: 30, right: HEAD };
    const early = printedBar([sharp, plain(1)], 4, 0.5, 1, BARLINE);
    expect(early.at).toEqual([0, 1]);
    expect(early.x[0]).toBeCloseTo(0.9 + 30 + 0.34 * PRINT_SPACE, 9);
  });

  it("keeps two notes a tie joins a tie's room apart, however tight", () => {
    // Two quavers, the first held on to the second, its tie leaving the head's edge.
    const tied: PrintColumn[] = [{ ...plain(0), tie: HEAD }, plain(0.5), plain(1)];
    const tight = printedBar(tied, 4, 0.5, 0, BARLINE);
    // Head to head, 0.85 of a space of air: what the sheet's closest two notes have.
    expect(tight.x[1] - tight.x[0]).toBeCloseTo(HEAD + HEAD + 0.85 * PRINT_SPACE, 9);
    expect(tight.x[1] - tight.x[0]).toBeGreaterThanOrEqual(2 * PRINT_SPACE);
    // The pair after it has no tie, and closes to its ink as ever.
    expect(tight.x[2] - tight.x[1]).toBeCloseTo(HEAD + HEAD + 0.35 * PRINT_SPACE, 9);
    // Where the notes' own room is more than that already, the tie asks nothing.
    const loose = printedBar(tied, 4, 0.5, 2, BARLINE);
    expect(loose.x).toEqual(printedBar([plain(0), plain(0.5), plain(1)], 4, 0.5, 2, BARLINE).x);
  });

  it("measures a tie's room from where the tie starts, not from the column's furthest ink", () => {
    // A flag reaches 26 right of the beat, high on its stem; the tie leaves
    // the head, 9.9 from it, and is held on to a head with a sharp before it.
    const flagged: PrintColumn = { at: 0, head: HEAD, accidental: 0, right: 26, tie: HEAD };
    const far = printedBar([flagged, plain(0.5)], 4, 0.5, 0, BARLINE);
    // The flag's own ink is the wider claim here, and the tie fits inside it.
    expect(far.x[1] - far.x[0]).toBeCloseTo(26 + HEAD + 0.35 * PRINT_SPACE, 9);
    // After its dots a tie starts further out, and the room is counted from there.
    const dotted: PrintColumn = { at: 0, head: HEAD, accidental: 0, right: 22, tie: 22 };
    const after = printedBar([dotted, plain(1.5)], 4, 0.5, 0, BARLINE);
    expect(after.x[1] - after.x[0]).toBeCloseTo(22 + HEAD + PRINT_TIE_AIR * PRINT_SPACE, 9);
    // It runs to the head, whatever accidental another note of that chord carries.
    const sharp: PrintColumn = { at: 0.5, head: HEAD, accidental: 30, right: HEAD };
    const to = printedBar([{ ...plain(0), tie: HEAD }, sharp], 4, 0.5, 0, BARLINE);
    expect(to.x[1] - to.x[0]).toBeCloseTo(HEAD + 30 + 0.35 * PRINT_SPACE, 9);
  });

  it("asks nothing of a bar for a tie that leaves it", () => {
    // The last note tied into the next bar: the barline's own clearances are
    // more than a tie needs, and they are the next bar's to keep.
    const out: PrintColumn[] = [plain(0), { ...plain(3.5), tie: HEAD }];
    expect(printedBar(out, 4, 0.5, 0, BARLINE)).toEqual(printedBar([plain(0), plain(3.5)], 4, 0.5, 0, BARLINE));
  });

  it("sorts a score's columns into its bars, each counted from the bar's first beat", () => {
    const col = (beat: number) => ({ beat, head: HEAD, accidental: 0, right: HEAD });
    const bars = barColumns([col(0), col(0.5), col(4), col(7.5)], 4, 2);
    expect(bars.map((b) => b.map((c) => c.at))).toEqual([
      [0, 0.5],
      [0, 3.5],
    ]);
    // Where a tie leaves a column for the next is the engraver's to say, and is passed on:
    // from a bar's first column and from any other, in any bar.
    const tied = barColumns([{ ...col(0), tie: 9.9 }, col(0.5), { ...col(5), tie: 12.5 }, col(5.5)], 4, 2);
    expect(tied[0][0].tie).toBe(9.9);
    expect("tie" in tied[0][1]).toBe(false);
    expect(tied[1].map((c) => c.tie)).toEqual([12.5, undefined]);
    expect(barColumns([col(0), { ...col(0.5), tie: 9.9 }, col(1)], 4, 1)[0].map((c) => c.tie)).toEqual([
      undefined,
      9.9,
      undefined,
    ]);
    // A bar with nothing drawn in it is still a bar, and nothing falls off the end.
    expect(barColumns([col(8)], 4, 3).map((b) => b.length)).toEqual([0, 0, 1]);
    expect(barColumns([col(12)], 4, 3)[2][0].at).toBe(4);
  });
});

describe("the ties a printed line makes room for", () => {
  const beats = [0, 0.5, 1, 2, 3.5];

  it("says where a tie starts on the column just before the one it is held on to", () => {
    expect(neighbourTies(beats, [{ from: 0.5, to: 1, start: 9.9 }])).toEqual([
      undefined,
      9.9,
      undefined,
      undefined,
      undefined,
    ]);
    // A head across a down stem starts its tie left of the beat: that is still where it starts.
    expect(neighbourTies(beats, [{ from: 1, to: 2, start: -9.9 }])[2]).toBe(-9.9);
  });

  it("reads a beat as the engraver does, to a millionth and no finer", () => {
    // Under half a millionth off is the same beat.
    expect(neighbourTies(beats, [{ from: 2 + 4e-7, to: 3.5 - 4e-7, start: 9.9 }])[3]).toBe(9.9);
    // A millionth apart is two columns: a tie to the further one passes over the nearer.
    const close = [0, 1, 1.000001, 2];
    expect(neighbourTies(close, [{ from: 0, to: 1.000001, start: 9.9 }])).toEqual(close.map(() => undefined));
    expect(neighbourTies(close, [{ from: 0, to: 1, start: 9.9 }])[0]).toBe(9.9);
    expect(neighbourTies(close, [{ from: 1, to: 1.000001, start: 9.9 }])[1]).toBe(9.9);
  });

  it("asks nothing for a tie that passes over a column on its way", () => {
    // Held from the first beat to the third, over the note on the second.
    expect(neighbourTies(beats, [{ from: 0, to: 1, start: 9.9 }])).toEqual(beats.map(() => undefined));
  });

  it("asks nothing for a tie that leaves the pattern, or joins a beat nothing is drawn at", () => {
    expect(neighbourTies(beats, [{ from: 3.5, to: 4, start: 9.9 }])).toEqual(beats.map(() => undefined));
    expect(neighbourTies(beats, [{ from: 2, to: 3, start: 9.9 }])).toEqual(beats.map(() => undefined));
    expect(neighbourTies(beats, [{ from: 0.25, to: 0.5, start: 9.9 }])).toEqual(beats.map(() => undefined));
    expect(neighbourTies([], [{ from: 0, to: 1, start: 9.9 }])).toEqual([]);
  });

  it("goes by the tie that starts furthest right where several leave a column for the next", () => {
    // A head across the stem, or a dotted chord's dots: that tie has the least air.
    const ties = [
      { from: 1, to: 2, start: 9.9 },
      { from: 1, to: 2, start: 29.6 },
      { from: 1, to: 2, start: 9.9 },
    ];
    expect(neighbourTies(beats, ties)[2]).toBe(29.6);
  });

  it("keeps a column's tie to its neighbour apart from its tie over it", () => {
    // Two voices on one beat: one held on to the next column, one past it.
    const ties = [
      { from: 0, to: 1, start: 40 },
      { from: 0, to: 0.5, start: 9.9 },
      { from: 0.5, to: 1, start: 12 },
    ];
    expect(neighbourTies(beats, ties)).toEqual([9.9, 12, undefined, undefined, undefined]);
  });
});

describe("a line, as printed", () => {
  const room = 1088;

  it("is stretched until it fills the page", () => {
    const bars = [montuno, quavers, montuno, quavers];
    const k = printedStretch(bars, 4, 0.5, room, BARLINE);
    expect(printedWidth(bars, 4, 0.5, k, BARLINE)).toBeCloseTo(room, 6);
  });

  /** Four bars of sixteenths whose ink, not their rooms, decides every place until the stretch is near two. */
  const crowded = Array.from({ length: 4 }, () =>
    Array.from({ length: 16 }, (_, i) => ({ at: i / 4, head: 30, accidental: 30, right: 30 })),
  );

  it("is as tight as its ink allows when even that overruns", () => {
    expect(printedStretch(crowded, 4, 0.25, room, BARLINE)).toBe(0);
  });

  it("is the tightest there is where the ink fills the room exactly", () => {
    // Every stretch up to one sets these bars the same, ink deciding it all,
    // so any of them fills the room. The answer is the least: one number, and
    // not wherever the halving happened to stop.
    const exact = printedWidth(crowded, 4, 0.25, 0, BARLINE);
    expect(printedWidth(crowded, 4, 0.25, 1, BARLINE)).toBe(exact);
    expect(printedStretch(crowded, 4, 0.25, exact, BARLINE)).toBe(0);
  });

  /** Lines as `setLines` gives them: four bars, then a ragged two. */
  const set: LineSet[] = [
    { firstBar: 0, bars: 4, header: 181, metre: true, beatPx: 70, ragged: false },
    { firstBar: 4, bars: 4, header: 160, metre: false, beatPx: 72, ragged: false },
    { firstBar: 8, bars: 2, header: 160, metre: false, beatPx: 72, ragged: true },
  ];
  const lines = setPrintedLines({
    lines: set,
    beatsPerBar: 4,
    pace: 0.5,
    columns: (bar) => (bar % 2 === 0 ? montuno : quavers),
    barline: BARLINE,
  });

  it("keeps the bars on each line that spacing by time put there", () => {
    expect(lines.map((l) => l.barX.length - 1)).toEqual([4, 4, 2]);
    expect(lines.map((l) => [l.start, l.end])).toEqual([
      [0, 16],
      [16, 32],
      [32, 40],
    ]);
  });

  it("ends every full line at the page's edge, and opens it where the header ends", () => {
    for (const [i, l] of lines.slice(0, 2).entries()) {
      expect(l.barX[0]).toBeCloseTo(set[i].header - 2, 9);
      expect(l.barX[l.barX.length - 1]).toBeCloseTo(PAGE_CONTENT_W - 0.9, 4);
    }
  });

  it("sets a short last line at the full lines' stretch, ragged", () => {
    expect(lines[2].stretch).toBeCloseTo(Math.min(lines[0].stretch, lines[1].stretch), 9);
    expect(lines[2].barX[2]).toBeLessThan(PAGE_CONTENT_W - 0.9 - 100);
  });

  it("puts a knot on every note, and on every downbeat", () => {
    const l = lines[0];
    expect(l.knots.length).toBe(montuno.length * 2 + quavers.length * 2);
    expect(l.knots.map((k) => k.beat).slice(0, 4)).toEqual([0, 0.5, 1.5, 2]);
    for (let i = 1; i < l.knots.length; i++) {
      expect(l.knots[i].beat).toBeGreaterThan(l.knots[i - 1].beat);
      expect(l.knots[i].x).toBeGreaterThan(l.knots[i - 1].x);
    }
  });

  it("takes the width time gave a lesson shorter than one line", () => {
    const [one] = setPrintedLines({
      lines: [{ firstBar: 0, bars: 2, header: 181, metre: true, beatPx: 68, ragged: true }],
      beatsPerBar: 4,
      pace: 0.5,
      columns: () => quavers,
      barline: BARLINE,
    });
    expect(one.barX[2] - one.barX[0]).toBeCloseTo(2 * 4 * 68, 4);
  });

  it("still fills the page where ties hold some of its notes apart", () => {
    // Every other quaver held on to the next: more of the line is ink, and
    // the stretch that fills it is found all the same.
    const held = quavers.map((c, i) => (i % 2 === 0 ? { ...c, tie: HEAD } : c));
    const [tight] = setPrintedLines({
      lines: [{ firstBar: 0, bars: 4, header: 181, metre: true, beatPx: 62, ragged: false }],
      beatsPerBar: 4,
      pace: 0.5,
      columns: () => held,
      barline: BARLINE,
      contentW: 1280,
    });
    expect(tight.stretch).toBeGreaterThan(0);
    expect(tight.stretch).toBeLessThan(1);
    expect(tight.barX[4]).toBeCloseTo(1280 - LINE_END_BARLINE_W / 2, 6);
    // Each tied pair has its tie's room; the pairs between give the line its fit.
    const gaps = tight.knots.slice(1, 8).map((k, i) => k.x - tight.knots[i].x);
    for (const g of [gaps[0], gaps[2], gaps[4], gaps[6]]) expect(g).toBeCloseTo(2 * HEAD + 0.85 * PRINT_SPACE, 9);
    for (const g of [gaps[1], gaps[3], gaps[5]]) expect(g).toBeLessThan(2 * PRINT_SPACE);
  });

  it("clears an end repeat's dots on the last line only, and still fills a full one", () => {
    const full = set.slice(0, 2);
    const o = { lines: full, beatsPerBar: 4, pace: 0.5, columns: () => quavers, barline: BARLINE };
    const plainLines = setPrintedLines(o);
    const dotted = setPrintedLines({ ...o, endInk: 60 });
    // The line before the last is untouched.
    expect(dotted[0]).toEqual(plainLines[0]);
    // The last still ends at the page's edge, its last note further from the line.
    const tail = (l: PrintedLine) => l.barX[l.barX.length - 1] - l.knots[l.knots.length - 1].x;
    expect(dotted[1].barX[4]).toBeCloseTo(PAGE_CONTENT_W - 0.9, 4);
    expect(tail(dotted[1])).toBeGreaterThanOrEqual(HEAD + 0.45 * PRINT_SPACE + 60 - 1e-9);
    expect(tail(plainLines[1])).toBeLessThan(HEAD + 0.45 * PRINT_SPACE + 60);
  });

  // A step usually ends on a short line, and the dots stand on that one.
  const DOTS = 13.09;
  const tailOf = (l: PrintedLine) => l.barX[l.barX.length - 1] - l.knots[l.knots.length - 1].x;
  const fullLine = { firstBar: 0, bars: 2, header: 181, metre: true, beatPx: 68, ragged: false };

  it("counts the dots where a short last line is too crowded for the full lines' stretch", () => {
    const whole = [plain(0)];
    const semiquavers = Array.from({ length: 16 }, (_, i) => plain(i / 4));
    const [full, last] = setPrintedLines({
      lines: [fullLine, { firstBar: 2, bars: 1, header: 160, metre: false, beatPx: 68, ragged: true }],
      beatsPerBar: 4,
      pace: 0.5,
      columns: (bar) => (bar < 2 ? whole : semiquavers),
      barline: BARLINE,
      contentW: 800,
      endInk: DOTS,
    });
    // Two whole notes stretch a long way to fill a line; sixteen semiquavers cannot follow them.
    expect(last.stretch).toBeLessThan(full.stretch);
    expect(last.barX[1]).toBeCloseTo(800 - 0.9, 4);
    expect(tailOf(last)).toBeGreaterThanOrEqual(HEAD + 0.45 * PRINT_SPACE + DOTS - 1e-9);
  });

  it("does not give a short last line the full lines' stretch where the dots alone make it overrun", () => {
    const o = { beatsPerBar: 4, pace: 0.5, columns: () => quavers, barline: BARLINE, contentW: 800 };
    const [alone] = setPrintedLines({ ...o, lines: [fullLine] });
    const bare = printedWidth([quavers], 4, 0.5, alone.stretch, BARLINE);
    const dotted = printedWidth([quavers], 4, 0.5, alone.stretch, BARLINE, DOTS);
    expect(dotted).toBeGreaterThan(bare + 1);
    // A last line with room for its bar at that stretch, and not for its bar and the dots.
    const room = (bare + dotted) / 2;
    const header = 800 - 0.9 - room + 2;
    const [full, last] = setPrintedLines({
      ...o,
      lines: [fullLine, { firstBar: 2, bars: 1, header, metre: false, beatPx: 68, ragged: true }],
      endInk: DOTS,
    });
    expect(full.stretch).toBeCloseTo(alone.stretch, 9);
    expect(last.stretch).toBeLessThan(full.stretch);
    expect(last.barX[1]).toBeLessThanOrEqual(800 - 0.9 + 1e-6);
    expect(tailOf(last)).toBeGreaterThanOrEqual(HEAD + 0.45 * PRINT_SPACE + DOTS - 1e-9);
  });
});

describe("the playhead on a printed line", () => {
  const line: PrintedLine = setPrintedLines({
    lines: [{ firstBar: 0, bars: 4, header: 181, metre: true, beatPx: 70, ragged: false }],
    beatsPerBar: 4,
    pace: 0.5,
    columns: (bar) => (bar % 2 === 0 ? montuno : quavers),
    barline: BARLINE,
  })[0];
  const endX = line.barX[line.barX.length - 1];

  it("is on every note exactly as it is due", () => {
    for (const k of line.knots) {
      expect(printedX(line, k.beat)).toBeCloseTo(k.x, 9);
      expect(printedPlayheadX(line, k.beat)).toBeCloseTo(k.x, 9);
    }
  });

  it("never stands still or goes back between two notes", () => {
    let prev = printedX(line, 0);
    for (let b = 0.001; b < line.end; b += 0.001) {
      const x = printedX(line, b);
      expect(x).toBeGreaterThan(prev);
      prev = x;
    }
  });

  it("changes speed without a jolt: the same speed either side of a note", () => {
    const h = 1e-5;
    for (const k of line.knots.slice(1)) {
      const before = (printedX(line, k.beat) - printedX(line, k.beat - h)) / h;
      const after = (printedX(line, k.beat + h) - printedX(line, k.beat)) / h;
      expect(after / before).toBeCloseTo(1, 2);
    }
  });

  it("slows over the crotchet and hurries through the quavers", () => {
    // Speed half way through the crotchet against half way through a quaver.
    const speed = (b: number) => (printedX(line, b + 1e-4) - printedX(line, b - 1e-4)) / 2e-4;
    expect(speed(1)).toBeLessThan(speed(2.25));
  });

  it("reaches the closing barline as the line ends, and waits on the first note", () => {
    expect(printedX(line, line.end - 1e-9)).toBeCloseTo(endX, 4);
    expect(printedPlayheadX(line, line.end)).toBeCloseTo(endX, 9);
    expect(printedPlayheadX(line, -2)).toBeCloseTo(line.knots[0].x, 9);
  });

  it("never runs past a note and back where a long note meets a run of short ones", () => {
    // A semibreve, then sixteenths with a sharp each: the playhead crawls
    // over the one and then moves seven times as fast. Eased with a plain
    // mean of the two speeds it would run past the first sixteenth before it
    // is due and come back to it.
    const sharps: PrintColumn[] = Array.from({ length: 16 }, (_, i) => ({
      at: i / 4,
      head: HEAD,
      accidental: 24,
      right: HEAD,
    }));
    const [uneven] = setPrintedLines({
      lines: [{ firstBar: 0, bars: 2, header: 181, metre: true, beatPx: 70, ragged: false }],
      beatsPerBar: 4,
      pace: 0.25,
      columns: (bar) => (bar === 0 ? [plain(0)] : sharps),
      barline: BARLINE,
      contentW: 900,
    });
    const speeds = uneven.knots.slice(1).map((k, i) => (k.x - uneven.knots[i].x) / (k.beat - uneven.knots[i].beat));
    expect(Math.max(...speeds) / Math.min(...speeds)).toBeGreaterThan(5);
    let prev = printedX(uneven, 0);
    for (let b = 0.001; b < uneven.end; b += 0.001) {
      const x = printedX(uneven, b);
      expect(x).toBeGreaterThan(prev);
      prev = x;
    }
  });

  it("passes a note at Fritsch and Butland's weighted speed, which leans to the nearer neighbour", () => {
    // By hand: three beats at 10 a beat, then one at 40. At the note between,
    // 3(3 + 1) / ((2·1 + 3)/10 + (1 + 2·3)/40) = 160/9, where the plain mean
    // of the two speeds is 25 and their unweighted harmonic mean 16.
    const hand: PrintedLine = {
      start: 0,
      end: 5,
      knots: [
        { beat: 0, x: 0 },
        { beat: 3, x: 30 },
        { beat: 4, x: 70 },
      ],
      barX: [-10, 110],
      stretch: 1,
    };
    const h = 1e-6;
    expect((printedX(hand, 3 + h) - printedX(hand, 3 - h)) / (2 * h)).toBeCloseTo(160 / 9, 4);
  });

  it("stays a number on a line whose notes turn back, which no layout makes", () => {
    // The weighted mean divides by each speed, and two speeds of opposite
    // sign cancel to a division by nothing. Such a note is passed at rest.
    const back: PrintedLine = {
      start: 0,
      end: 3,
      knots: [
        { beat: 0, x: 0 },
        { beat: 1, x: 50 },
        { beat: 2, x: 0 },
      ],
      barX: [-10, 50],
      stretch: 1,
    };
    for (let b = 0; b <= 3; b += 0.01) expect(Number.isFinite(printedX(back, b))).toBe(true);
    const h = 1e-6;
    expect((printedX(back, 1 + h) - printedX(back, 1 - h)) / (2 * h)).toBeCloseTo(0, 3);
  });

  it("places the bars either side of the line off its ends, for the ties that cross them", () => {
    expect(printedX(line, -1)).toBeLessThan(line.knots[0].x);
    expect(printedX(line, line.end)).toBeGreaterThan(endX);
  });
});
