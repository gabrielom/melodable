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
 *
 * A page can be spaced two ways (turn 13): **by time**, a beat the same width
 * all along a line, as the scrolling staff is; or **as printed**, each note
 * given the room an engraver gives it. The second is the section at the end.
 */

import { MIN_NOTE_GAP_PX } from "./notation";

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

// ------------------------------------------------------------ as printed

/**
 * Spaced as printed (turn 13 of the design, 13b and 13c).
 *
 * An engraver gives each note room by its length, but not in proportion to
 * it: each doubling of length adds about one staff space, so among quavers a
 * crotchet gets about one and a half times a quaver's room and a minim twice,
 * where time gives them two and four times. Accidentals, dots, flags and
 * rests always get the room their ink needs, and each line is then stretched
 * to fill the width of the page. That is what this does.
 *
 * **It keeps the lines and the pages spacing by time gives** (13q question
 * 5): `setPrintedLines` is handed `setLines`'s answer and only moves the
 * notes along each line, so switching spacing never moves a bar to another
 * line or page. A note at the lesson's pace gets two staff spaces either way
 * and anything longer gets less as printed, so a line that holds its bars by
 * time holds them as printed, stretched rather than squeezed. Only ink that
 * alone overran a line could not be helped, and then the line is set as
 * tight as its ink allows.
 *
 * The cost is that a beat no longer has one width, so nothing on a printed
 * line can find a moment by multiplying: where a beat stands is `printedX`,
 * through the notes' own places, and that is also what moves the playhead.
 */

/** A staff space, in page units: two of them is the closest notes' room (`MIN_NOTE_GAP_PX`). */
export const PRINT_SPACE = MIN_NOTE_GAP_PX / 2;

/**
 * A note's room, in staff spaces: two for a note that moves at the lesson's
 * own pace — the room the scrolling sheet gives its closest notes — and one
 * more each time the length doubles. Never under `PRINT_MIN_ROOM`, however
 * short; what a quick note's ink needs is guarded separately.
 */
export const PRINT_PACE_ROOM = 2;
export const PRINT_DOUBLING_ROOM = 1;
export const PRINT_MIN_ROOM = 0.6;

/** The least air between one column's ink and the next's, in staff spaces. */
export const PRINT_INK_AIR = 0.35;

/**
 * The least air between two neighbouring columns a tie joins, in staff
 * spaces, from where the tie leaves the one to the head it is held on to: a
 * tie is ink, and needs its clearance either side and some length between.
 * It is the air the scrolling sheet's closest two notes leave one — two
 * spaces from head to head, less the heads, 0.84 — so a tie on a tight
 * printed line is the tie that sheet draws. With `PRINT_INK_AIR` alone the
 * two heads stood 0.35 of a space apart and the tie between them was left
 * out (the staff draws one in whatever air there is now, `tieSpan`, but
 * under a third of a space it is a speck): a note held on read as a note
 * struck again.
 */
export const PRINT_TIE_AIR = 0.85;

/** The least air between a bar's last ink and its closing barline, in staff spaces. */
export const PRINT_BARLINE_AIR = 0.45;

/**
 * The share of a bar's last note's room that stands before its closing
 * barline. The rest is on the far side: the next bar's first note keeps its
 * own distance from the line, as after any barline.
 */
export const PRINT_BEFORE_BARLINE = 0.6;

/** A bar with nothing in it but its whole rest is at least this wide, in staff spaces. */
export const PRINT_EMPTY_BAR = 5;

/** Something drawn at a beat of a bar, and how far its ink reaches either side of the beat (page units). */
export interface PrintColumn {
  /** Beats from the bar's first. */
  at: number;
  /** Left of the beat: the heads (more for a chord stepped aside). */
  head: number;
  /** Left of the beat: the accidentals, 0 with none. */
  accidental: number;
  /** Right of the beat: a head on the far side of its stem, a dot, a flag. */
  right: number;
  /**
   * Where a tie to the very next column starts, right of the beat: the far
   * edge of its head, or of its dots. Absent with no such tie.
   */
  tie?: number;
}

/** What only the renderer can say about a barline and a plain note (page units). */
export interface PrintBarline {
  /** The line's own width. */
  width: number;
  /** The clearance it keeps from a notehead after it, and from an accidental's ink (the sheet's `leadOf`). */
  headClear: number;
  accidentalClear: number;
  /** Half a plain notehead: where a bar with nothing on its first beat puts that beat. */
  plainHead: number;
}

/** A tie as the engraver measures it: the beats of the two columns it joins, and where it starts, right of its own. */
export interface PrintTie {
  from: number;
  to: number;
  start: number;
}

/**
 * Which columns a tie leaves for **the very next one**, and where it starts
 * there (`PrintColumn.tie`): one answer a column, in the columns' own order,
 * `undefined` where no tie does. Only a neighbour's tie needs room made for
 * it. One that passes over a column on its way has that column's whole room,
 * and one held on to a beat nothing is drawn at joins nothing here. Where
 * several heads of a column are tied to the next, the one starting furthest
 * right decides: its tie has the least air.
 *
 * `beats` are the columns' beats, ascending. The engraver measures where a
 * tie starts and this says which of them count, so that the rule is where a
 * test can see it: no unit test sees a canvas.
 */
export function neighbourTies(beats: readonly number[], ties: readonly PrintTie[]): (number | undefined)[] {
  // The engraver's own reading of "the same beat" (`pageColumns`): a millionth.
  const keyOf = (beat: number) => Math.round(beat * 1e6);
  const index = new Map<number, number>();
  beats.forEach((b, i) => index.set(keyOf(b), i));
  const out: (number | undefined)[] = beats.map(() => undefined);
  for (const t of ties) {
    const i = index.get(keyOf(t.from));
    if (i === undefined || i + 1 >= beats.length || keyOf(beats[i + 1]) !== keyOf(t.to)) continue;
    out[i] = Math.max(out[i] ?? -Infinity, t.start);
  }
  return out;
}

/**
 * A score's columns, as the engraver measures them at their pattern beats
 * (`SheetStaff.pageColumns`), sorted into the pattern's bars: each bar's
 * own, counted from the bar's first beat. What `setPrintedLines` asks for,
 * for the page and for a step written out to learn alike.
 */
export function barColumns(
  columns: readonly { beat: number; head: number; accidental: number; right: number; tie?: number }[],
  beatsPerBar: number,
  bars: number,
): PrintColumn[][] {
  const out: PrintColumn[][] = Array.from({ length: Math.max(1, bars) }, () => []);
  for (const c of columns) {
    const bar = Math.max(0, Math.min(out.length - 1, Math.floor(c.beat / beatsPerBar + EPS)));
    const col: PrintColumn = { at: c.beat - bar * beatsPerBar, head: c.head, accidental: c.accidental, right: c.right };
    if (c.tie !== undefined) col.tie = c.tie;
    out[bar].push(col);
  }
  return out;
}

/** A note's room, in page units, at a stretch of 1. */
export function printedRoom(length: number, pace: number): number {
  const doublings = Math.log2(Math.max(EPS, length) / Math.max(EPS, pace));
  return PRINT_SPACE * Math.max(PRINT_MIN_ROOM, PRINT_PACE_ROOM + PRINT_DOUBLING_ROOM * doublings);
}

/**
 * A bar as printed at a stretch: its width, barline centre to barline
 * centre, and every column's place from its opening barline. The bar's first
 * beat always has a place, so the playhead has somewhere to be on every
 * downbeat — a column's, or where a note there would stand when nothing is
 * drawn there (a bar's own rest stands in its middle instead).
 */
export interface PrintedBar {
  width: number;
  /** Beats from the bar's first, ascending, and x from its opening barline. */
  at: number[];
  x: number[];
}

/**
 * Set one bar as printed. `stretch` scales the rooms notes ask for and never
 * the clearances ink asks for, which is how a line is justified.
 *
 * `closeInk` is ink standing before the bar's closing barline, as far left of
 * its centre as that: an end repeat's dots, where a step is written out once
 * to learn. The bar's last note keeps clear of it as it does of the line.
 */
export function printedBar(
  columns: readonly PrintColumn[],
  beatsPerBar: number,
  pace: number,
  stretch: number,
  barline: PrintBarline,
  closeInk = 0,
): PrintedBar {
  const room = (length: number) => printedRoom(length, pace) * stretch;
  const opening = (c: Pick<PrintColumn, "head" | "accidental">) =>
    barline.width / 2 +
    Math.max(c.head + barline.headClear, c.accidental > 0 ? c.accidental + barline.accidentalClear : 0);
  const cols = columns
    .filter((c) => c.at > -EPS && c.at < beatsPerBar - EPS)
    .sort((a, b) => a.at - b.at);
  const downbeat: PrintColumn = { at: 0, head: barline.plainHead, accidental: 0, right: 0 };
  if (cols.length === 0) {
    return {
      width: Math.max(room(beatsPerBar), PRINT_EMPTY_BAR * PRINT_SPACE),
      at: [0],
      x: [opening(downbeat)],
    };
  }
  // Nothing on the downbeat: it still has a place, with no ink of its own.
  const all = cols[0].at > EPS ? [downbeat, ...cols] : cols;
  const at = [Math.max(0, all[0].at)];
  const x = [opening(all[0])];
  for (let i = 1; i < all.length; i++) {
    const a = all[i - 1];
    const b = all[i];
    const ink = a.right + Math.max(b.head, b.accidental) + PRINT_INK_AIR * PRINT_SPACE;
    // A tie from the one to the other is ink as well, and no stretch closes it.
    const tied = a.tie === undefined ? 0 : a.tie + b.head + PRINT_TIE_AIR * PRINT_SPACE;
    at.push(b.at);
    x.push(x[i - 1] + Math.max(room(b.at - a.at), ink, tied));
  }
  const last = all[all.length - 1];
  const close = Math.max(
    room(beatsPerBar - last.at) * PRINT_BEFORE_BARLINE,
    last.right + PRINT_BARLINE_AIR * PRINT_SPACE + Math.max(barline.width / 2, closeInk),
  );
  return { width: x[x.length - 1] + close, at, x };
}

/**
 * How wide some bars are as printed, end to end, at a stretch. `endInk` is
 * ink before the last one's closing barline (`printedBar`'s `closeInk`).
 */
export function printedWidth(
  bars: readonly (readonly PrintColumn[])[],
  beatsPerBar: number,
  pace: number,
  stretch: number,
  barline: PrintBarline,
  endInk = 0,
): number {
  let w = 0;
  bars.forEach((cols, i) => {
    w += printedBar(cols, beatsPerBar, pace, stretch, barline, i === bars.length - 1 ? endInk : 0).width;
  });
  return w;
}

/**
 * The stretch at which some bars, printed, fill `room` exactly. Width only
 * grows with the stretch, so it is found by halving. Bars whose ink alone
 * overruns the room get 0, the tightest there is.
 */
export function printedStretch(
  bars: readonly (readonly PrintColumn[])[],
  beatsPerBar: number,
  pace: number,
  room: number,
  barline: PrintBarline,
  endInk = 0,
): number {
  const width = (k: number) => printedWidth(bars, beatsPerBar, pace, k, barline, endInk);
  if (width(0) >= room) return 0;
  let lo = 0;
  let hi = 1;
  while (width(hi) < room && hi < 1 << 12) hi *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (width(mid) > room) hi = mid;
    else lo = mid;
  }
  return lo;
}

/** A line of the page as printed, in the same page units as `LineSet`. */
export interface PrintedLine {
  /** The run beat it starts on, and the one it ends before. */
  start: number;
  end: number;
  /**
   * Every column on it, and each bar's first beat: run beats and x, both
   * ascending. A note stands exactly where its knot is.
   */
  knots: { beat: number; x: number }[];
  /** Its barlines: the first (not drawn — the header stands there) to the closing one. */
  barX: number[];
  /** The stretch its rooms were set at. */
  stretch: number;
}

/**
 * The lines `setLines` set, printed: the same bars on each, full lines
 * stretched to the page's width, a short last line at the full lines' own
 * stretch unless that would overrun — `setLines`'s own policy, for the same
 * reasons.
 *
 * `columns` gives a run bar's columns. A lesson shorter than one line has no
 * full line to copy, and takes the width spacing by time gave it — which is
 * what its bars would have on a full line.
 */
export function setPrintedLines(o: {
  lines: readonly LineSet[];
  beatsPerBar: number;
  /** The length that gets two staff spaces: the lesson's pace (`Score.gap`). */
  pace: number;
  columns: (runBar: number) => readonly PrintColumn[];
  barline: PrintBarline;
  contentW?: number;
  /**
   * Ink before the last line's closing barline, as far left of its centre as
   * this: an end repeat's dots, where a step is written out once to learn.
   * A page has none.
   */
  endInk?: number;
}): PrintedLine[] {
  const contentW = o.contentW ?? PAGE_CONTENT_W;
  const bpb = o.beatsPerBar;
  const roomOf = (header: number) => contentW - LINE_END_BARLINE_W / 2 - (header - LINE_START_INSET);
  const barsOf = (l: LineSet) => Array.from({ length: l.bars }, (_, j) => o.columns(l.firstBar + j));
  const endInkOf = (i: number) => (i === o.lines.length - 1 ? (o.endInk ?? 0) : 0);
  // Every line but the last holds a full line's bars. A lesson of one line
  // is a full one unless spacing by time left it ragged, short of the bars a
  // line holds.
  const isFull = (l: LineSet) => (o.lines.length > 1 ? l.bars === o.lines[0].bars : !l.ragged);

  const stretches = o.lines.map((l, i) =>
    isFull(l) ? printedStretch(barsOf(l), bpb, o.pace, roomOf(l.header), o.barline, endInkOf(i)) : -1,
  );
  const full = stretches.filter((k) => k >= 0).sort((a, b) => a - b);
  const typical = full.length > 0 ? full[Math.floor((full.length - 1) / 2)] : -1;

  return o.lines.map((l, i) => {
    const bars = barsOf(l);
    const room = roomOf(l.header);
    const endInk = endInkOf(i);
    let k = stretches[i];
    if (k < 0) {
      if (typical >= 0 && printedWidth(bars, bpb, o.pace, typical, o.barline, endInk) <= room + EPS) k = typical;
      else {
        const wide = typical >= 0 ? room : Math.min(room, l.bars * bpb * l.beatPx);
        k = printedStretch(bars, bpb, o.pace, wide, o.barline, endInk);
      }
    }
    const start = l.firstBar * bpb;
    const barX = [l.header - LINE_START_INSET];
    const knots: { beat: number; x: number }[] = [];
    bars.forEach((cols, j) => {
      const bar = printedBar(cols, bpb, o.pace, k, o.barline, j === bars.length - 1 ? endInk : 0);
      bar.at.forEach((at, c) => knots.push({ beat: start + j * bpb + at, x: barX[j] + bar.x[c] }));
      barX.push(barX[j] + bar.width);
    });
    return { start, end: start + l.bars * bpb, knots, barX, stretch: k };
  });
}

/**
 * Where a beat stands on a printed line — and so where the playhead is at
 * that beat (13d, row 3): **exactly on every note as the note is due**, and
 * between two notes at the speed that brings it to the next one on time,
 * eased so that it never jerks. It slows over a long note and hurries through
 * short ones, as an eye following a printed part does.
 *
 * The easing is a monotone cubic through the knots (Fritsch and Carlson's,
 * with Fritsch and Butland's weighted tangents): its speed is continuous along
 * the line, and it never stands still or runs backwards between two knots, so
 * it never overshoots a note and comes back. The line's closing barline is
 * the last knot, reached as the line ends.
 *
 * Outside the line — the bars either side, which a line draws and clips so
 * that a tie runs off its end — beats go on at the line's average pace, the
 * next bar's first beat standing as far after the closing barline as this
 * line's first stands after its opening.
 */
export function printedX(line: PrintedLine, beat: number): number {
  const k = line.knots;
  const endX = line.barX[line.barX.length - 1];
  if (k.length === 0) return endX;
  const first = k[0];
  const avg = (endX - first.x) / Math.max(EPS, line.end - first.beat);
  if (beat <= first.beat) return first.x - (first.beat - beat) * avg;
  if (beat >= line.end) return endX + (first.x - line.barX[0]) + (beat - line.end) * avg;

  // The knots and the closing barline, as one run of points.
  const n = k.length + 1;
  const tOf = (i: number) => (i < k.length ? k[i].beat : line.end);
  const xOf = (i: number) => (i < k.length ? k[i].x : endX);
  const slope = (i: number) => (xOf(i + 1) - xOf(i)) / Math.max(EPS, tOf(i + 1) - tOf(i));
  const tangent = (i: number) => {
    if (i <= 0) return slope(0);
    if (i >= n - 1) return slope(n - 2);
    const s0 = slope(i - 1);
    const s1 = slope(i);
    if (s0 <= 0 || s1 <= 0) return 0;
    const h0 = tOf(i) - tOf(i - 1);
    const h1 = tOf(i + 1) - tOf(i);
    return (3 * (h0 + h1)) / ((2 * h1 + h0) / s0 + (h1 + 2 * h0) / s1);
  };

  // The last point at or before the beat.
  let lo = 0;
  let hi = n - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tOf(mid) <= beat) lo = mid;
    else hi = mid - 1;
  }
  const h = Math.max(EPS, tOf(lo + 1) - tOf(lo));
  const u = Math.min(1, Math.max(0, (beat - tOf(lo)) / h));
  const m0 = tangent(lo) * h;
  const m1 = tangent(lo + 1) * h;
  const u2 = u * u;
  const u3 = u2 * u;
  return (
    (2 * u3 - 3 * u2 + 1) * xOf(lo) +
    (u3 - 2 * u2 + u) * m0 +
    (-2 * u3 + 3 * u2) * xOf(lo + 1) +
    (u3 - u2) * m1
  );
}

/**
 * The playhead on a printed line: `printedX`, held on the line's first note
 * until it is due and on the closing barline once the line is done.
 */
export function printedPlayheadX(line: PrintedLine, beat: number): number {
  const first = line.knots[0];
  if (first && beat <= first.beat) return first.x;
  if (beat >= line.end) return line.barX[line.barX.length - 1];
  return printedX(line, beat);
}
