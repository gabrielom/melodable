/**
 * The page view's layout (turn 12 of the design): the run written out as
 * printed pages, a few bars to a line and a few lines to a page, set once for
 * the lesson the way a PDF is — the playhead runs along a line, drops to the
 * next, and the pages turn by themselves.
 *
 * Pure. What only drawing can measure — how wide a line's header is, where a
 * barline stands, how far the ink reaches above and below the staves — is
 * handed in by the renderer, which owns the font (`PageView`). What is decided
 * here is the arithmetic and the policy: how many bars a line holds and how
 * they are spaced, how many lines a page holds and where each stands, and
 * which two pages are on the desk.
 *
 * Everything is in the staff's own units, where a staff space is 17 — the
 * scrolling sheet's engraving size — so a page is engraved by the same code
 * at the same size and only scaled on the way to the screen.
 */

/** The page's side margins, and the width the music is set in between them. */
export const PAGE_MARGIN_X = 96;
/**
 * The width a line is set in. The design's: four bars of El Día de Mi Suerte
 * at its own closest spacing (two staff spaces a quaver), with the first
 * line's clefs, key and metre in front of them.
 */
export const PAGE_CONTENT_W = 1269;
export const PAGE_W = PAGE_CONTENT_W + 2 * PAGE_MARGIN_X;
/** A4's proportion: the long side is the short side times the square root of two. */
export const PAGE_H = PAGE_W * Math.SQRT2;
export const PAGE_MARGIN_TOP = 110;
export const PAGE_MARGIN_BOTTOM = 120;
/** What the title takes off the first page, above its first line. */
export const PAGE_TITLE_BLOCK = 150;

/**
 * The least room between one line's ink and the next's: two staff spaces.
 * And the most a page spreads its lines to fill itself — six — so a short
 * last page keeps its lines together at the top rather than strewing them
 * down the paper.
 */
export const LINE_GAP_MIN = 34;
export const LINE_GAP_MAX = 102;

/** A printed part's usual four bars a line, and never more. */
export const MAX_BARS_PER_LINE = 4;

/**
 * The first barline of a line is not drawn — the clefs and the key stand
 * there instead — and the music area starts this far after where it would
 * have been, which keeps the ink of a line's first note clear of the header.
 */
export const LINE_START_INSET = 2;

/** A barline's own width, which the line's right edge has to take in. */
export const LINE_END_BARLINE_W = 1.8;

const EPS = 1e-6;

/**
 * How many bars a line holds: as many as fit, up to four, at the spacing the
 * lesson's closest notes need (`natural`, pixels a beat). One at the least,
 * however tight — a bar cannot be split across lines.
 */
export function barsPerLine(beatsPerBar: number, natural: number, room: number): number {
  for (let n = MAX_BARS_PER_LINE; n > 1; n--) {
    if (n * beatsPerBar * natural <= room + 0.02) return n;
  }
  return 1;
}

/** A line: the run bars it holds, counted from 0. */
export interface LineBars {
  firstBar: number;
  bars: number;
}

/** Cut a run of `bars` into lines of `per`; the last line takes what is left. */
export function breakLines(bars: number, per: number): LineBars[] {
  const out: LineBars[] = [];
  const step = Math.max(1, Math.floor(per));
  for (let b = 0; b < bars; b += step) out.push({ firstBar: b, bars: Math.min(step, bars - b) });
  return out;
}

/**
 * The spacing that makes a line end exactly at the page's edge.
 *
 * A line runs from where its first barline would stand to its last barline,
 * and the barlines stand **before** their bar's first note by a lead that the
 * renderer works out from the ink either side (`leadOf` on the sheet) — which
 * depends on the spacing, since a wider bar leaves more room before the line.
 * So this solves it by iterating: set the beats to fill the room the leads
 * leave, measure the leads again at that spacing, and repeat until it holds.
 * It settles in two or three rounds; the leads move by fractions of a pixel.
 *
 * `room` is from the hidden first barline to the last barline's centre;
 * `leads(px)` gives the lead before the line's first note and before the
 * bar after its last.
 */
export function justify(
  beats: number,
  room: number,
  leads: (beatPx: number) => { start: number; end: number },
  guess: number,
): number {
  let px = guess > 0 ? guess : room / Math.max(1, beats);
  for (let i = 0; i < 8; i++) {
    const { start, end } = leads(px);
    const next = (room - start + end) / Math.max(EPS, beats);
    if (Math.abs(next - px) < 0.001) return next;
    px = next;
  }
  return px;
}

/** One line of the page, set: its bars, its header and its spacing. */
export interface LineSet extends LineBars {
  /** The header's width: brace, clefs, key, and the metre on the first line. */
  header: number;
  /** Whether this line's header carries the metre — the run's first line only. */
  metre: boolean;
  /** Pixels a beat along this line. */
  beatPx: number;
  /** A short last line is left ragged, as a page leaves it, rather than stretched. */
  ragged: boolean;
}

/**
 * Set every line of a run: how many bars each holds, and how far apart its
 * beats are.
 *
 * Full lines are justified to the page's width (`justify`). A short last line
 * is set at the full lines' own spacing and left ragged — stretched to the
 * edge, its three bars would be spaced a third wider than every bar before
 * them — unless even that would overrun the page.
 */
export function setLines(o: {
  bars: number;
  beatsPerBar: number;
  /** Pixels a beat the closest notes need (two staff spaces between them). */
  natural: number;
  /** Header widths: with the metre (the run's first line), and without. */
  headerFirst: number;
  header: number;
  /** The leads before a line's first note and after its last bar, at a spacing. */
  leads: (firstBar: number, bars: number, beatPx: number) => { start: number; end: number };
  contentW?: number;
}): LineSet[] {
  const contentW = o.contentW ?? PAGE_CONTENT_W;
  const roomOf = (header: number) => contentW - LINE_END_BARLINE_W / 2 - (header - LINE_START_INSET);
  const per = barsPerLine(o.beatsPerBar, o.natural, roomOf(o.headerFirst));
  const lines = breakLines(o.bars, per).map((l, i) => {
    const metre = i === 0;
    return { ...l, metre, header: metre ? o.headerFirst : o.header };
  });

  const out: LineSet[] = [];
  const full: number[] = [];
  for (const l of lines) {
    if (l.bars < per) continue;
    const room = roomOf(l.header);
    const beatPx = justify(l.bars * o.beatsPerBar, room, (px) => o.leads(l.firstBar, l.bars, px), o.natural);
    full.push(beatPx);
  }
  const sorted = [...full].sort((a, b) => a - b);
  const typical = sorted.length > 0 ? sorted[Math.floor((sorted.length - 1) / 2)] : 0;

  let k = 0;
  for (const l of lines) {
    if (l.bars >= per) {
      out.push({ ...l, beatPx: full[k++], ragged: false });
      continue;
    }
    const room = roomOf(l.header);
    const beats = l.bars * o.beatsPerBar;
    // The spacing of a full line, or — with no full line to copy, a lesson
    // shorter than one — what a full line would get.
    const want = typical > 0 ? typical : room / (per * o.beatsPerBar);
    const { start, end } = o.leads(l.firstBar, l.bars, want);
    if (start + beats * want - end <= room + EPS) {
      out.push({ ...l, beatPx: want, ragged: true });
    } else {
      const beatPx = justify(beats, room, (px) => o.leads(l.firstBar, l.bars, px), want);
      out.push({ ...l, beatPx, ragged: false });
    }
  }
  return out;
}

/**
 * Lines onto pages, greedily: each page takes as many lines as fit with
 * `gap` between them, the first page under its title. A line taller than a
 * whole page still gets one to itself.
 *
 * Returns each page's line indices.
 */
export function packPages(
  heights: readonly number[],
  firstRoom: number,
  room: number,
  gap: number = LINE_GAP_MIN,
): number[][] {
  const pages: number[][] = [];
  let i = 0;
  while (i < heights.length) {
    const avail = pages.length === 0 ? firstRoom : room;
    const page: number[] = [];
    let used = 0;
    while (i < heights.length) {
      const need = used + (page.length > 0 ? gap : 0) + heights[i];
      if (page.length > 0 && need > avail + EPS) break;
      used = need;
      page.push(i++);
    }
    pages.push(page);
  }
  return pages;
}

/**
 * Where each line of a page stands: from `top` down, the room left over
 * shared out between them so the page is filled — up to `LINE_GAP_MAX`
 * between two lines, so a page with few lines keeps them together.
 */
export function lineTops(heights: readonly number[], top: number, bottom: number): number[] {
  const n = heights.length;
  if (n === 0) return [];
  const total = heights.reduce((a, h) => a + h, 0);
  const gap = n > 1 ? Math.min(LINE_GAP_MAX, Math.max(LINE_GAP_MIN, (bottom - top - total) / (n - 1))) : 0;
  const out: number[] = [];
  let y = top;
  for (const h of heights) {
    out.push(y);
    y += h + gap;
  }
  return out;
}

/**
 * The two pages on the desk, for a playhead on `page` (from 0), on its
 * `line` (from 0 within the page).
 *
 * Pages keep their side, as in a book: even pages on the left, odd on the
 * right. **A page turns one line after you arrive on its neighbour** — the
 * design's `[1|2] → [3|2] → [3|4]` — so the page you have just finished stays
 * beside you while you play the first line of the next, and the one after is
 * already there before you need it. Only one side changes at a time.
 *
 * Returns one page or two; one only when the run has one page.
 */
export function spreadPages(page: number, line: number, pages: number): number[] {
  if (pages <= 1) return [0];
  const p = Math.max(0, Math.min(pages - 1, page));
  const partner = line === 0 && p > 0 ? p - 1 : p + 1 < pages ? p + 1 : p - 1;
  return [p, partner];
}

/** A page's side of the desk: 0 left, 1 right. */
export const sideOf = (page: number): 0 | 1 => (page % 2 === 0 ? 0 : 1);

/**
 * The desk while a loop region is going round: **the pages do not turn**.
 *
 * A region on one page, or across two that face each other, puts those pages
 * up and leaves them there, the region's first line deciding the partner of a
 * page that is alone — the same rule as `spreadPages`, read where the loop
 * starts. A region longer than two pages cannot be held still on one desk,
 * and gets null: the pages follow the playhead as in a run.
 */
export function loopSpread(
  firstPage: number,
  lastPage: number,
  firstLine: number,
  pages: number,
): number[] | null {
  if (lastPage - firstPage > 1) return null;
  if (lastPage > firstPage) return [firstPage, lastPage];
  return spreadPages(firstPage, firstLine, pages);
}

/** Index of the last entry of `starts` (ascending) at or before `beat`; 0 before the first. */
export function indexAt(starts: readonly number[], beat: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  if (hi < 0 || beat < starts[0]) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= beat + EPS) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Fit two pages side by side into a desk of `w` by `h`: as tall as the desk
 * allows less its padding, unless two pages that tall would not fit across,
 * then as wide. Returns the scale from page units to the screen and each
 * side's box.
 */
export function fitSpread(
  w: number,
  h: number,
  pad: number,
  gap: number,
): { scale: number; boxes: { x: number; y: number; w: number; h: number }[] } {
  const byHeight = Math.max(1, h - 2 * pad) / PAGE_H;
  const byWidth = Math.max(1, (w - 2 * pad - gap) / 2) / PAGE_W;
  const scale = Math.max(0.01, Math.min(byHeight, byWidth));
  const pw = PAGE_W * scale;
  const ph = PAGE_H * scale;
  const x0 = (w - (2 * pw + gap)) / 2;
  const y0 = Math.max(pad, (h - ph) / 2);
  return {
    scale,
    boxes: [0, 1].map((i) => ({ x: x0 + i * (pw + gap), y: y0, w: pw, h: ph })),
  };
}
