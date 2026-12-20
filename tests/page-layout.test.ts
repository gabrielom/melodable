import { describe, expect, it } from "vitest";
import {
  LINE_GAP_MAX,
  LINE_GAP_MIN,
  MAX_BARS_PER_LINE,
  PAGE_CONTENT_W,
  PAGE_H,
  PAGE_MARGIN_BOTTOM,
  PAGE_MARGIN_TOP,
  PAGE_TITLE_BLOCK,
  PAGE_W,
  barsPerLine,
  breakLines,
  fitSpread,
  indexAt,
  justify,
  lineTops,
  loopSpread,
  packPages,
  setLines,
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
