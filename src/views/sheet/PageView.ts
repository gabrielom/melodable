/**
 * Canvas renderer for the page view (turn 12 of the design): the run written
 * out as printed pages, two side by side on a desk, the playhead running
 * along each line and dropping to the next, and the pages turning by
 * themselves — the bird's-eye view beside the scrolling sheet.
 *
 * **Nothing here writes music.** Every line is engraved by `SheetStaff`, the
 * scrolling sheet's own renderer, from the same score, at the same size, and
 * scaled on the way to the screen; so a page and the staff can never disagree
 * about a note. What this class adds is the paper: where each line stands on
 * which page (`engine/page-layout.ts` decides, from measurements the engraver
 * makes), which two pages are up, and what moves over them — the band behind
 * the line being played, the playhead, the rings under the notes it is on,
 * the wrong-note dots, the loop region and the count-in.
 *
 * A page is spaced by time, a beat the same width all along a line as on the
 * scrolling staff, or as printed (turn 13), each note given the room an
 * engraver gives it. Printed, the lines and pages are the same ones and only
 * the notes move along each line — and with them the playhead, which keeps
 * pace with the notes instead of a steady speed (`printedPlayheadX`).
 *
 * A page holds a few hundred chords, so a line is engraved once into a plate
 * of its own and drawn from that, and engraved again only when one of its
 * notes changes colour. Same shape as the other renderers otherwise: driven by
 * the trainer's single rAF loop, no Vue, no per-frame reactivity (invariant 6).
 */

import {
  LINE_START_INSET,
  PAGE_CONTENT_W,
  PAGE_H,
  PAGE_MARGIN_BOTTOM,
  PAGE_MARGIN_TOP,
  PAGE_MARGIN_X,
  PAGE_TITLE_BLOCK,
  PAGE_W,
  type PrintColumn,
  type PrintedLine,
  fitSpread,
  indexAt,
  lineTops,
  loopSpread,
  packPages,
  printedPlayheadX,
  printedX,
  setLines,
  setPrintedLines,
  sideOf,
  spreadPages,
} from "@/engine/page-layout";
import { MIN_NOTE_GAP_PX } from "@/engine/notation";
import type { NoteInstance } from "@/engine/scoring";
import type { Score } from "@/engine/score";
import type { Rating } from "@/engine/types";
import type { LaneFrame, LaneRenderer, PageFrame, VisibleWindow } from "@/views/lane-frame";
import { MONO, SANS, WRONG_DOT_R, fitCanvas, paintCountIn, paintWrong } from "@/views/lane-geometry";
import { SheetStaff, type PageLine } from "@/views/sheet/SheetStaff";

/** The desk's padding round the pages and the gap between them: the design's, a little tighter on a narrow window. */
const WIDE = 1288;
const PAD = { wide: 12, narrow: 10 };
const GAP = { wide: 18, narrow: 14 };
/** A page's corners, as drawn: the panel's three in dark, two in light. */
const PAGE_RADIUS = { dark: 3, light: 2 } as const;

/**
 * A line's box on its page: room over the staves for the bar number, and
 * clearance round whatever ink leaves them. Lines are packed by these boxes,
 * so a line whose notes climb far above the staff takes the room it needs and
 * a plain one takes no more than the bar number does.
 */
const BAR_NUMBER_ROOM = 50;
const INK_CLEAR = 12;

/** The band behind the line being played: past the staves, past the box, and either side of the text block. */
const BAND_STAFF = 62;
const BAND_BOX = 8;
const BAND_SIDE = 30;

/** The playhead's reach over and under the staves (page units) and its width (screen pixels). */
const PLAYHEAD_REACH = 26;
const PLAYHEAD_PX = 2;
/** The loop region: its tint over the bars, and its edges in screen pixels. */
const TINT_ALPHA = 0.14;
const EDGE_PX = 2;

/** A page turn crossfades over this long, or is instant with reduced motion. */
const TURN_MS = 250;

/** A plate's margin round its line, in page units — a tie's bow, a stray stem. */
const PLATE_PAD = 20;
const PLATE_X0 = -4;
const PLATE_X1 = PAGE_CONTENT_W + 20;

/** A line of a page, laid out. */
interface Line extends PageLine {
  /** Its page, and its place on that page from the top. */
  page: number;
  row: number;
  /** Its box: the room its ink needs, top and bottom. */
  boxTop: number;
  boxBottom: number;
  /** Where each of its barlines stands, its first (not drawn) to its last. */
  barX: number[];
  /** Over and under the staves, before the line is placed. */
  up: number;
  down: number;
  /** The run's notes it draws, as pass and index pairs — what its plate depends on. */
  notes: Int32Array;
}

interface Layout {
  score: Score;
  targets: PageFrame["targets"];
  passes: number;
  beatsPerBar: number;
  keyFifths: number;
  staves: LaneFrame["staves"];
  lines: Line[];
  /** Each page's lines, by index. */
  pages: number[][];
  /** Each line's first beat, for finding the line a beat is on. */
  starts: number[];
  /** The run's length in beats. */
  runBeats: number;
  /** The system's height, top line to bottom line. */
  systemH: number;
  /** Set as printed rather than spaced by time. */
  printed: boolean;
}

/** A line engraved once, and what it was engraved from. */
interface Plate {
  canvas: HTMLCanvasElement;
  /** Every note it draws, as the colour it was drawn in — it is engraved again when this changes. */
  sig: string;
  /** The frame it was engraved with: the rings under the playhead are placed from the same notes. */
  frame: LaneFrame;
}

/** A page leaving its side of the desk, fading out over the one replacing it. */
interface Fade {
  ghost: HTMLCanvasElement;
  from: number;
}

const RATING_CODE: Record<Rating, string> = {
  perfect: "p",
  great: "g",
  early: "e",
  late: "l",
  miss: "m",
};

export class PageView implements LaneRenderer {
  private ctx: CanvasRenderingContext2D;
  /** The scrolling sheet's renderer, which engraves every line of every page. */
  private engraver: SheetStaff;
  private layout: Layout | null = null;
  private plates = new Map<number, Plate>();
  /** What every plate was engraved at; a change to any of it engraves them all again. */
  private plateKey: unknown[] = [];
  private visible: VisibleWindow = { behind: 0, ahead: 0 };
  private onScreen: VisibleWindow = { behind: 0, ahead: 0 };
  /** The page on each side of the desk last frame, and where the sides were. */
  private shown: (number | null)[] = [null, null];
  private lastBoxes: { x: number; y: number; w: number; h: number }[] = [];
  private fades: (Fade | null)[] = [null, null];

  constructor(private readonly el: HTMLCanvasElement) {
    const ctx = el.getContext("2d");
    if (!ctx) throw new Error("PageView: no 2d context");
    this.ctx = ctx;
    this.engraver = new SheetStaff(el);
  }

  resize(): void {
    const dpr = fitCanvas(this.el);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** No chord ribbon on a page. */
  ribbonBarAt(): number | null {
    return null;
  }

  /**
   * The beats the trainer needs notes for: the two pages on the desk — or,
   * while a loop region goes round, the time round being played, since the
   * page shows that one and no other.
   */
  visibleBeats(): VisibleWindow {
    return this.visible;
  }

  /** The two pages on the desk, for the strip's rectangle. */
  overviewView(): VisibleWindow {
    return this.onScreen;
  }

  draw(f: LaneFrame): void {
    const ctx = this.ctx;
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    const page = f.page;
    if (!page || page.score.loopBeats <= 0) {
      ctx.clearRect(0, 0, W, H);
      return;
    }
    const p = f.palette;
    const dpr = window.devicePixelRatio || 1;
    const L = this.layoutFor(f, page);
    if (L.lines.length === 0) {
      ctx.fillStyle = p.desk;
      ctx.fillRect(0, 0, W, H);
      return;
    }

    const wide = W >= WIDE;
    const { scale, boxes } = fitSpread(W, H, wide ? PAD.wide : PAD.narrow, wide ? GAP.wide : GAP.narrow);

    // The line the playhead is on, and the pages that are up.
    const runBeat = Math.max(0, Math.min(L.runBeats, page.runBeat));
    const ci = indexAt(L.starts, Math.min(runBeat, L.runBeats - 1e-6));
    const cur = L.lines[ci];
    const desk = this.deskFor(L, page, cur);
    this.engravedThisFrame = false;

    // A side whose page changes fades from the old page to the new — the
    // canvas still holds last frame's, so it is lifted off before painting.
    this.startFades(desk, boxes, f.reducedMotion, dpr);

    // What the trainer needs instances for, and what the strip should frame.
    const up = desk.filter((d): d is number => d !== null);
    const first = L.lines[L.pages[Math.min(...up)][0]];
    const lastPage = L.pages[Math.max(...up)];
    const last = L.lines[lastPage[lastPage.length - 1]];
    this.onScreen = {
      behind: Math.max(0, page.runBeat - first.start),
      ahead: Math.max(0, last.end - page.runBeat),
    };
    this.visible = page.loop
      ? { behind: Math.max(0, page.runBeat - page.loop.from), ahead: Math.max(0, page.loop.to - page.runBeat) }
      : this.onScreen;

    this.keepPlates(f, L, scale, dpr);
    const state = this.statesFor(f, page);

    ctx.fillStyle = p.desk;
    ctx.fillRect(0, 0, W, H);
    for (const side of [0, 1] as const) {
      const pg = desk[side];
      if (pg === null) continue;
      this.paintPage(f, page, L, pg, boxes[side], scale, dpr, ci, runBeat, state);
      const fade = this.fades[side];
      if (fade) this.paintFade(fade, side, boxes[side], dpr);
    }

    // The count-in plays over the side the run does not start on, so the
    // first line stays in full view while the beats are counted.
    if (f.countIn) {
      const side = (1 - sideOf(cur.page)) as 0 | 1;
      const box = boxes[side];
      if (desk[side] !== null) {
        ctx.fillStyle = p.scrim;
        roundRect(ctx, box.x, box.y, box.w, box.h, PAGE_RADIUS[f.theme]);
        ctx.fill();
      }
      ctx.save();
      ctx.translate(box.x, box.y);
      paintCountIn(ctx, f, box.w, box.h);
      ctx.restore();
    }

    this.prefetch(f, page, L, desk, scale, dpr, state);
    this.shown = desk;
    this.lastBoxes = boxes;
  }

  // ------------------------------------------------------------- layout

  /**
   * Lay the run out on pages, once for as long as the lesson, its key and its
   * staves stand. The engraver measures; `engine/page-layout.ts` decides.
   */
  private layoutFor(f: LaneFrame, page: PageFrame): Layout {
    const c = this.layout;
    if (
      c &&
      c.score === page.score &&
      c.targets === page.targets &&
      c.passes === page.passes &&
      c.beatsPerBar === f.beatsPerBar &&
      c.keyFifths === f.keyFifths &&
      c.staves === f.staves &&
      c.printed === page.printed
    ) {
      return c;
    }
    const score = page.score;
    const bpb = Math.max(1, f.beatsPerBar);
    const patternBars = Math.max(1, Math.round(score.loopBeats / bpb));
    const passes = Number.isFinite(page.passes) ? Math.max(1, Math.round(page.passes)) : 1;
    const runBars = patternBars * passes;
    // The engraver's view of the run: the lesson's own score, over every pass.
    const ef: LaneFrame = { ...f, score, passes };
    const head = this.engraver.pageHeader(ef);
    // The scrolling sheet's own spacing (`Score.gap`, a quick note passing
    // through already counted at the room it needs), so the two views agree
    // on how much of this music fits a line.
    const set = setLines({
      bars: runBars,
      beatsPerBar: bpb,
      natural: score.gap > 0 ? MIN_NOTE_GAP_PX / score.gap : 0,
      headerFirst: head.metre,
      header: head.plain,
      leads: (firstBar, bars, px) =>
        this.engraver.pageLeads(ef, score, firstBar * bpb, (firstBar + bars) * bpb, px),
    });

    // How far each bar's ink leaves the staves. Read at the lines' usual
    // spacing: only a tie's bow depends on it, and by a fraction of a pixel.
    const spacings = set.map((l) => l.beatPx).sort((a, b) => a - b);
    const reach = this.engraver.barReach(score, bpb, spacings[Math.floor((spacings.length - 1) / 2)] ?? 1);
    const systemH = this.engraver.pageSystemHeight(ef);
    const loop = score.loopBeats;

    // As printed: the same lines, the notes moved along them (turn 13).
    const printed = page.printed ? this.printedLines(score, bpb, patternBars, set) : null;

    const lines: Line[] = set.map((l, li) => {
      const start = l.firstBar * bpb;
      const end = (l.firstBar + l.bars) * bpb;
      const musicX = l.header;
      let x0: number;
      let beatPx = l.beatPx;
      let endX: number;
      let barX: number[];
      const print = printed?.[li];
      if (print) {
        // What a printed line keeps of these is for whoever asks without
        // knowing: its first note, and the pace it averages.
        barX = print.barX;
        endX = barX[barX.length - 1];
        x0 = print.knots[0]?.x ?? musicX;
        beatPx = (endX - x0) / Math.max(1e-6, end - start);
      } else {
        const leads = this.engraver.pageLeads(ef, score, start, end, l.beatPx);
        x0 = musicX - LINE_START_INSET + leads.start;
        const xOf = (b: number) => x0 + (b - start) * l.beatPx;
        endX = xOf(end) - leads.end;
        barX = [musicX - LINE_START_INSET];
        for (let k = 1; k < l.bars; k++) {
          const b = start + k * bpb;
          barX.push(xOf(b) - this.engraver.pageLeads(ef, score, b, b, l.beatPx).end);
        }
        barX.push(endX);
      }

      let above = 0;
      let below = 0;
      for (let k = 0; k < l.bars; k++) {
        const bar = (l.firstBar + k) % patternBars;
        above = Math.max(above, reach.above[bar] ?? 0);
        below = Math.max(below, reach.below[bar] ?? 0);
      }

      // The notes it draws: its own, and a bar either side for the ties that
      // cross its ends.
      const from = start - bpb - 1;
      const to = end + bpb + 1;
      const notes: number[] = [];
      for (let pass = Math.max(0, Math.floor(from / loop)); pass <= Math.min(passes - 1, Math.floor(to / loop)); pass++) {
        page.targets.forEach((t, index) => {
          const beat = pass * loop + t.beat;
          if (beat >= from && beat <= to) notes.push(pass, index);
        });
      }

      return {
        start,
        end,
        beatPx,
        x0,
        musicX,
        endX,
        barX,
        printed: print,
        top: 0,
        metre: l.metre,
        final: l.firstBar + l.bars === runBars,
        barNumber: l.firstBar + 1,
        page: 0,
        row: 0,
        boxTop: 0,
        boxBottom: 0,
        up: Math.max(BAR_NUMBER_ROOM, above + INK_CLEAR),
        down: Math.max(INK_CLEAR, below + INK_CLEAR),
        notes: Int32Array.from(notes),
      };
    });

    const height = (l: Line) => l.up + systemH + l.down;
    const room = PAGE_H - PAGE_MARGIN_TOP - PAGE_MARGIN_BOTTOM;
    const pages = packPages(lines.map(height), room - PAGE_TITLE_BLOCK, room);
    pages.forEach((idx, pg) => {
      const top = PAGE_MARGIN_TOP + (pg === 0 ? PAGE_TITLE_BLOCK : 0);
      const tops = lineTops(idx.map((i) => height(lines[i])), top, PAGE_H - PAGE_MARGIN_BOTTOM);
      idx.forEach((i, row) => {
        const l = lines[i];
        l.page = pg;
        l.row = row;
        l.boxTop = tops[row];
        l.top = tops[row] + l.up;
        l.boxBottom = tops[row] + height(l);
      });
    });

    this.plates.clear();
    return (this.layout = {
      score,
      targets: page.targets,
      passes: page.passes,
      beatsPerBar: f.beatsPerBar,
      keyFifths: f.keyFifths,
      staves: f.staves,
      lines,
      pages,
      starts: lines.map((l) => l.start),
      runBeats: runBars * bpb,
      systemH,
      printed: page.printed,
    });
  }

  /**
   * The lines spacing by time set, printed: every bar's columns as the
   * engraver measures them, and `engine/page-layout.ts` spacing them.
   */
  private printedLines(
    score: Score,
    bpb: number,
    patternBars: number,
    set: ReturnType<typeof setLines>,
  ): PrintedLine[] {
    const bars: PrintColumn[][] = Array.from({ length: patternBars }, () => []);
    for (const c of this.engraver.pageColumns(score)) {
      const bar = Math.max(0, Math.min(patternBars - 1, Math.floor(c.beat / bpb + 1e-6)));
      bars[bar].push({ at: c.beat - bar * bpb, head: c.head, accidental: c.accidental, right: c.right });
    }
    return setPrintedLines({
      lines: set,
      beatsPerBar: bpb,
      // The length that gets two staff spaces: the one the scrolling sheet
      // gives them, so a page and the staff agree on the music's pace.
      pace: score.gap > 0 ? score.gap : 1,
      columns: (runBar) => bars[runBar % patternBars],
      barline: this.engraver.pageBarline(),
    });
  }

  /**
   * The pages on the desk, by side: even pages on the left, odd on the right.
   * A loop region holds its pages still (`loopSpread`); otherwise they follow
   * the playhead and turn one line after it reaches a page (`spreadPages`).
   */
  private deskFor(L: Layout, page: PageFrame, cur: Line): (number | null)[] {
    const count = L.pages.length;
    let up: number[] | null = null;
    if (page.loop) {
      const a = L.lines[indexAt(L.starts, page.loop.from)];
      const b = L.lines[indexAt(L.starts, Math.max(page.loop.from, page.loop.to - 1e-6))];
      up = loopSpread(a.page, b.page, a.row, count);
    }
    up ??= spreadPages(cur.page, cur.row, count);
    const desk: (number | null)[] = [null, null];
    for (const pg of up) desk[sideOf(pg)] = pg;
    return desk;
  }

  // ------------------------------------------------------------- inking

  /**
   * How each note of the run is inked this frame: its rating, or null while
   * it is still to come.
   *
   * In a run, the run's own ratings — the strip's. While a loop region goes
   * round, the time round being played and no other, mapped back onto the
   * run's notes through the region's sources: the notes ahead of the playhead
   * are to come again, so they wear no result, as on the scrolling staff.
   */
  private statesFor(f: LaneFrame, page: PageFrame): (pass: number, index: number) => Rating | null {
    const loop = page.loop;
    if (!loop) return (pass, index) => page.ratings.get(`${pass}:${index}`) ?? null;
    const length = Math.max(1e-6, loop.to - loop.from);
    const round = Math.floor(f.absBeat / length);
    const now = new Map<string, Rating>();
    for (const inst of f.instances) {
      if (inst.loopIndex !== round || !inst.resolved || !inst.rating) continue;
      const src = loop.sources[inst.index];
      if (src) now.set(`${src.loopIndex}:${src.index}`, inst.rating);
    }
    return (pass, index) => now.get(`${pass}:${index}`) ?? null;
  }

  /** The colour each of a line's notes is drawn in, as a string to compare. */
  private signature(page: PageFrame, line: Line, state: (pass: number, index: number) => Rating | null): string {
    let sig = "";
    const n = line.notes;
    for (let i = 0; i < n.length; i += 2) {
      const r = page.targets[n[i + 1]]?.accompaniment ? null : state(n[i], n[i + 1]);
      sig += r ? RATING_CODE[r] : ".";
    }
    return sig;
  }

  /**
   * The frame a line is engraved with: the lesson's score over the run's
   * passes, and an instance for each note it draws, carrying the colour the
   * note is to be inked in. Nothing else of an instance is read on a page.
   */
  private lineFrame(
    f: LaneFrame,
    page: PageFrame,
    line: Line,
    state: (pass: number, index: number) => Rating | null,
  ): LaneFrame {
    const instances: NoteInstance[] = [];
    const n = line.notes;
    for (let i = 0; i < n.length; i += 2) {
      const pass = n[i];
      const index = n[i + 1];
      const t = page.targets[index];
      if (!t) continue;
      const rating = t.accompaniment ? null : state(pass, index);
      instances.push({
        id: `${pass}:${index}`,
        index,
        lane: t.lane,
        beat: t.beat,
        loopIndex: pass,
        time: 0,
        resolved: rating !== null,
        rating,
        accompaniment: t.accompaniment === true,
        hand: t.hand,
        duration: t.duration,
        endTime: 0,
        heldFrom: null,
        releasedAt: null,
        hold: null,
      });
    }
    return { ...f, score: page.score, passes: this.layout?.passes ?? page.passes, instances, labelMode: "note" };
  }

  // ------------------------------------------------------------- plates

  /** Throw every plate away when what they were engraved at changes, and keep only the pages in use. */
  private keepPlates(f: LaneFrame, L: Layout, scale: number, dpr: number): void {
    const key = [L, f.theme, f.colourMode, scale, dpr, f.hueOrder, f.instrument];
    if (key.some((k, i) => k !== this.plateKey[i])) {
      this.plates.clear();
      this.plateKey = key;
    }
  }

  /** A line's plate, engraved again if any of its notes has changed colour since. */
  private plate(
    f: LaneFrame,
    page: PageFrame,
    L: Layout,
    li: number,
    scale: number,
    dpr: number,
    state: (pass: number, index: number) => Rating | null,
  ): Plate {
    const line = L.lines[li];
    const sig = this.signature(page, line, state);
    const held = this.plates.get(li);
    if (held && held.sig === sig) return held;

    const k = scale * dpr;
    const y0 = line.boxTop - PLATE_PAD;
    const y1 = line.boxBottom + PLATE_PAD;
    const canvas = held?.canvas ?? document.createElement("canvas");
    const w = Math.max(1, Math.ceil((PLATE_X1 - PLATE_X0) * k));
    const h = Math.max(1, Math.ceil((y1 - y0) * k));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const c = canvas.getContext("2d");
    const frame = this.lineFrame(f, page, line, state);
    if (c) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, w, h);
      c.setTransform(k, 0, 0, k, -PLATE_X0 * k, -y0 * k);
      this.engraver.paintPageLine(c, frame, line);
    }
    const plate = { canvas, sig, frame };
    this.plates.set(li, plate);
    return plate;
  }

  /**
   * Engrave one line of the next page ahead of the turn, when this frame has
   * engraved nothing else — so the page arriving at a turn is already there,
   * rather than five lines engraved in the frame it appears.
   */
  private prefetch(
    f: LaneFrame,
    page: PageFrame,
    L: Layout,
    desk: (number | null)[],
    scale: number,
    dpr: number,
    state: (pass: number, index: number) => Rating | null,
  ): void {
    const up = desk.filter((d): d is number => d !== null);
    const next = Math.max(...up) + 1;
    const keep = new Set<number>();
    for (const pg of [...up, next]) for (const li of L.pages[pg] ?? []) keep.add(li);
    for (const li of [...this.plates.keys()]) if (!keep.has(li)) this.plates.delete(li);
    if (this.engravedThisFrame) return;
    for (const li of L.pages[next] ?? []) {
      if (this.plates.has(li)) continue;
      this.plate(f, page, L, li, scale, dpr, state);
      return;
    }
  }

  private engravedThisFrame = false;

  // ------------------------------------------------------------- painting

  /** One page on its side of the desk: the paper, its lines, and what moves over them. */
  private paintPage(
    f: LaneFrame,
    page: PageFrame,
    L: Layout,
    pg: number,
    box: { x: number; y: number; w: number; h: number },
    scale: number,
    dpr: number,
    ci: number,
    runBeat: number,
    state: (pass: number, index: number) => Rating | null,
  ): void {
    const ctx = this.ctx;
    const p = f.palette;
    const r = PAGE_RADIUS[f.theme];
    const cur = L.lines[ci];

    // The paper, with a hairline round it.
    ctx.fillStyle = p.hair;
    roundRect(ctx, box.x - 1, box.y - 1, box.w + 2, box.h + 2, r + 1);
    ctx.fill();
    ctx.fillStyle = p.lane;
    roundRect(ctx, box.x, box.y, box.w, box.h, r);
    ctx.fill();

    ctx.save();
    roundRect(ctx, box.x, box.y, box.w, box.h, r);
    ctx.clip();
    // Page units, from the page's top-left corner.
    ctx.translate(box.x, box.y);
    ctx.scale(scale, scale);
    this.furniture(f, page, pg, L.pages.length);

    const lines = L.pages[pg];
    const band = (l: Line) => ({
      top: Math.min(l.top - BAND_STAFF, l.boxTop - BAND_BOX),
      bottom: Math.max(l.top + L.systemH + BAND_STAFF, l.boxBottom + BAND_BOX),
    });

    // The line being played, lit — under everything, like the strip's viewport.
    if (cur.page === pg) {
      const b = band(cur);
      ctx.fillStyle = p.viewFill;
      ctx.fillRect(PAGE_MARGIN_X - BAND_SIDE, b.top, PAGE_CONTENT_W + 2 * BAND_SIDE, b.bottom - b.top);
    }

    // The loop region, tinted over its bars.
    const tint = page.tint;
    const edges: { x: number; top: number; bottom: number }[] = [];
    if (tint) {
      for (const li of lines) {
        const l = L.lines[li];
        if (tint.to <= l.start || tint.from >= l.end) continue;
        const bpb = L.beatsPerBar;
        const a = l.barX[Math.round((Math.max(tint.from, l.start) - l.start) / bpb)];
        const z = l.barX[Math.round((Math.min(tint.to, l.end) - l.start) / bpb)];
        const b = band(l);
        ctx.globalAlpha = TINT_ALPHA;
        ctx.fillStyle = p.accent;
        ctx.fillRect(PAGE_MARGIN_X + a, b.top, z - a, b.bottom - b.top);
        ctx.globalAlpha = 1;
        if (tint.from >= l.start) edges.push({ x: PAGE_MARGIN_X + a, ...b });
        if (tint.to <= l.end) edges.push({ x: PAGE_MARGIN_X + z, ...b });
      }
    }
    ctx.restore();

    // The lines themselves, each from its plate, on whole device pixels so a
    // plate is copied rather than resampled.
    ctx.save();
    roundRect(ctx, box.x, box.y, box.w, box.h, r);
    ctx.clip();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const li of lines) {
      const plate = this.ensurePlate(f, page, L, li, scale, dpr, state);
      const l = L.lines[li];
      ctx.drawImage(
        plate.canvas,
        Math.round((box.x + scale * (PAGE_MARGIN_X + PLATE_X0)) * dpr),
        Math.round((box.y + scale * (l.boxTop - PLATE_PAD)) * dpr),
      );
    }
    ctx.restore();

    ctx.save();
    roundRect(ctx, box.x, box.y, box.w, box.h, r);
    ctx.clip();
    ctx.translate(box.x, box.y);
    ctx.scale(scale, scale);
    ctx.fillStyle = p.accent;
    for (const e of edges) ctx.fillRect(e.x - EDGE_PX / scale / 2, e.top, EDGE_PX / scale, e.bottom - e.top);

    if (cur.page === pg) {
      // The rings under the notes the playhead is on, while a run is going.
      if (f.playing && !f.countIn) {
        const plate = this.plates.get(ci);
        ctx.save();
        ctx.translate(PAGE_MARGIN_X, 0);
        if (plate) this.engraver.paintPageRings(ctx, plate.frame, cur, runBeat);
        ctx.restore();
      }
      // The playhead, on whole device pixels. Spaced by time, at a steady
      // speed along the line, like the scrolling staff's. Printed, keeping
      // pace with the notes: on each as it is due, slower over a long one
      // and quicker through short ones (turn 13, 13d row 3).
      const x =
        PAGE_MARGIN_X +
        (cur.printed
          ? printedPlayheadX(cur.printed, runBeat)
          : Math.min(cur.endX, cur.x0 + (runBeat - cur.start) * cur.beatPx));
      const px = Math.round((box.x + scale * x) * dpr) / dpr;
      const w = PLAYHEAD_PX / scale;
      ctx.fillStyle = p.head;
      ctx.fillRect(
        (px - box.x) / scale - w / 2,
        cur.top - PLAYHEAD_REACH,
        w,
        L.systemH + 2 * PLAYHEAD_REACH,
      );
    }
    ctx.restore();

    this.paintWrong(f, page, L, pg, box, scale);
  }

  /** A plate for a line, counting what was engraved so a frame never engraves ahead as well. */
  private ensurePlate(
    f: LaneFrame,
    page: PageFrame,
    L: Layout,
    li: number,
    scale: number,
    dpr: number,
    state: (pass: number, index: number) => Rating | null,
  ): Plate {
    const before = this.plates.get(li);
    const plate = this.plate(f, page, L, li, scale, dpr, state);
    if (plate !== before) this.engravedThisFrame = true;
    return plate;
  }

  /** The page's own print: the title over the first page, the running title over the rest, and the page number. */
  private furniture(f: LaneFrame, page: PageFrame, pg: number, pages: number): void {
    const ctx = this.ctx;
    const p = f.palette;
    ctx.textBaseline = "alphabetic";
    if (pg === 0) {
      ctx.fillStyle = p.txt;
      ctx.textAlign = "center";
      ctx.font = `600 56px ${SANS}`;
      // A long name is set smaller rather than run off the paper.
      const w = ctx.measureText(page.title).width;
      if (w > PAGE_CONTENT_W) ctx.font = `600 ${Math.floor((56 * PAGE_CONTENT_W) / w)}px ${SANS}`;
      ctx.fillText(page.title, PAGE_W / 2, PAGE_MARGIN_TOP + 70);
    } else {
      ctx.fillStyle = p.txt3;
      ctx.textAlign = "left";
      ctx.font = `500 22px ${MONO}`;
      ctx.letterSpacing = "2px";
      ctx.fillText(page.title.toUpperCase(), PAGE_MARGIN_X, PAGE_MARGIN_TOP - 38, PAGE_CONTENT_W);
    }
    ctx.fillStyle = p.txt3;
    ctx.textAlign = "center";
    ctx.font = `500 24px ${MONO}`;
    ctx.letterSpacing = "2px";
    ctx.fillText(`${pg + 1}  /  ${pages}`, PAGE_W / 2, PAGE_H - 62);
    ctx.letterSpacing = "0px";
    ctx.textAlign = "left";
  }

  /**
   * The wrong notes, where they were struck: at the moment on the line and on
   * the staff line of the pitch played, and at their screen size — a page is
   * drawn at a third of the staff's, and a dot that small would be gone.
   * While looping, only the time round being played, like the notes.
   */
  private paintWrong(
    f: LaneFrame,
    page: PageFrame,
    L: Layout,
    pg: number,
    box: { x: number; y: number; w: number; h: number },
    scale: number,
  ): void {
    const p = f.palette;
    const loop = page.loop;
    const length = loop ? Math.max(1e-6, loop.to - loop.from) : 0;
    const round = loop ? Math.floor(f.absBeat / length) : 0;
    for (const m of f.wrongMarks) {
      let beat = f.absBeat + (m.time - f.now) / f.secPerBeat;
      if (loop) {
        if (Math.floor(beat / length) !== round) continue;
        beat = loop.from + (beat - round * length);
      }
      if (beat < 0 || beat >= L.runBeats) continue;
      const l = L.lines[indexAt(L.starts, beat)];
      if (l.page !== pg) continue;
      // Printed, where the playhead was when it was struck — between the notes
      // either side, by time — so a dot's distance from a note is no longer
      // the same time everywhere on the line.
      const x = PAGE_MARGIN_X + (l.printed ? printedX(l.printed, beat) : l.x0 + (beat - l.start) * l.beatPx);
      const y = this.engraver.pagePitchY(f, l.top, m.lane);
      paintWrong(this.ctx, box.x + scale * x, box.y + scale * y, WRONG_DOT_R, p.rating.miss, p.lane);
    }
  }

  // ------------------------------------------------------------- turning

  /** Lift last frame's page off any side whose page is about to change. */
  private startFades(
    desk: (number | null)[],
    boxes: { x: number; y: number; w: number; h: number }[],
    reduced: boolean,
    dpr: number,
  ): void {
    for (const side of [0, 1] as const) {
      const was = this.shown[side];
      const now = desk[side];
      if (was === now) continue;
      const box = this.lastBoxes[side];
      const same =
        box && boxes[side] && Math.abs(box.w - boxes[side].w) < 0.5 && Math.abs(box.h - boxes[side].h) < 0.5;
      if (reduced || was === null || now === null || !same) {
        this.fades[side] = null;
        continue;
      }
      const ghost = this.fades[side]?.ghost ?? document.createElement("canvas");
      const sx = Math.round(box.x * dpr);
      const sy = Math.round(box.y * dpr);
      const sw = Math.max(1, Math.round(box.w * dpr));
      const sh = Math.max(1, Math.round(box.h * dpr));
      ghost.width = sw;
      ghost.height = sh;
      const g = ghost.getContext("2d");
      if (!g) continue;
      g.drawImage(this.el, sx, sy, sw, sh, 0, 0, sw, sh);
      this.fades[side] = { ghost, from: performance.now() };
    }
  }

  /** The page that left, fading out over the one that came. */
  private paintFade(fade: Fade, side: 0 | 1, box: { x: number; y: number; w: number; h: number }, dpr: number): void {
    const t = (performance.now() - fade.from) / TURN_MS;
    if (t >= 1) {
      this.fades[side] = null;
      return;
    }
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1 - t;
    ctx.drawImage(fade.ghost, Math.round(box.x * dpr), Math.round(box.y * dpr));
    ctx.restore();
  }
}

/** A rounded rectangle's path, made current. */
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  if (r <= 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.roundRect(x, y, w, h, r);
}
