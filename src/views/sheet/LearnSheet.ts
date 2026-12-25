/**
 * Canvas renderer for the learn view in SHEET and PAGE (turn 14 of the design
 * canvas, 14a and 14c): a song's step written out once, on the steps screen
 * beside the column of steps, before any run.
 *
 * **Nothing here writes music**, as for the page view: every line is engraved
 * by `SheetStaff` from the step's own score, and only scaled on the way to the
 * screen. What this class adds is the setting — a short step large and
 * across the pane, a long one at the scrolling sheet's size in lines down it,
 * scrolling when it is longer than the pane (`engine/learn.ts` decides) — and
 * what moves over it: LISTEN's playhead and the rings under the notes it is
 * on, or the notes NOTE BY NOTE waits for.
 *
 * Spaced by time, a beat the same width along a line, or — in PAGE with the
 * page's spacing `AS PRINTED` — as printed (turn 13), as the run's pages will
 * be: the same lines at the same size, the notes moved along each
 * (`learnPrintedLines`), and LISTEN's playhead keeping pace with them as the
 * page's does (`learnPlayheadX`).
 *
 * Each line is engraved once into a plate and drawn from that: nothing on it
 * changes colour, since nothing is graded here. Driven by the trainer's single
 * rAF loop like every renderer (invariant 6).
 */

import { LINE_START_INSET, barColumns, type PrintColumn, type PrintedLine } from "@/engine/page-layout";
import {
  learnLines,
  learnPlayheadX,
  learnPrintedLines,
  learnScale,
  scrollToShow,
  squeezed,
  type LearnLine,
} from "@/engine/learn";
import { MIN_NOTE_GAP_PX } from "@/engine/notation";
import type { NoteInstance } from "@/engine/scoring";
import type { Score } from "@/engine/score";
import type { LaneFrame, LaneRenderer, LearnFrame, VisibleWindow } from "@/views/lane-frame";
import { MONO, fitCanvas } from "@/views/lane-geometry";
import { SheetStaff, type PageLine } from "@/views/sheet/SheetStaff";

/**
 * The pane's margins either side of the music (the design's 44 on a 1100px
 * pane, the same share of a narrower one down to 16), and above and below it
 * (CSS pixels).
 */
const MARGIN_X = 44;
const MARGIN_X_SHARE = 0.04;
const MARGIN_X_MIN = 16;
const MARGIN_Y = 16;
/** Between one line's box and the next's, in staff units. */
const LINE_GAP = 40;
/** Room over a line for its bar number, and for the ×N over the last; clearance round ink (staff units). */
const BAR_NUMBER_ROOM = 50;
const REPEAT_ROOM = 30;
const INK_CLEAR = 12;
/** A bar number's size, and the ×N's: the design's 13, in staff units. */
const NUMBER_PX = 13;
/** The ×N stands this far above the top line, right-aligned on the final barline's outer edge. */
const REPEAT_RISE = 14;
const REPEAT_REACH = 12;
/** The playhead: its reach over and under the system (staff units) and its width (CSS pixels). */
const PLAYHEAD_REACH = 26;
const PLAYHEAD_PX = 2;
/** A plate's margin round its line, in staff units — a tie's bow, a stray stem. */
const PLATE_PAD = 20;
const PLATE_X0 = -4;
/** The scroll indicator, as the design draws it. */
const THUMB_W = 4;
const THUMB_INSET = 5;
const THUMB_ALPHA = 0.45;
/** How quickly the view follows the line being played, a share of the way each frame. */
const FOLLOW = 0.2;

interface Line extends PageLine {
  /** Its box, in staff units from the top of the step. */
  boxTop: number;
  boxBottom: number;
  /** In from the pane's left margin, in staff units: a single line held at its widest spacing stands centred. */
  indent: number;
  /** Its right edge, final barline included. */
  right: number;
}

interface Layout {
  key: unknown[];
  score: Score;
  repeats: number;
  scale: number;
  scrolls: boolean;
  lines: Line[];
  /** The whole step's height in staff units. */
  height: number;
  systemH: number;
  /** One time round the step, none of it judged — what the plates are inked from. */
  instances: NoteInstance[];
}

export class LearnSheet implements LaneRenderer {
  private ctx: CanvasRenderingContext2D;
  /** The scrolling sheet's renderer, which engraves every line. */
  private engraver: SheetStaff;
  private layout: Layout | null = null;
  private plates = new Map<number, HTMLCanvasElement>();
  private plateKey: unknown[] = [];
  /** The frame the plates are engraved with, and the rings drawn from. */
  private plateFrame: LaneFrame | null = null;
  /** How far down the step the pane is scrolled, in CSS pixels. */
  private scroll = 0;
  /** Asked for by the wheel since the last frame. */
  private pending = 0;

  constructor(private readonly el: HTMLCanvasElement) {
    const ctx = el.getContext("2d");
    if (!ctx) throw new Error("LearnSheet: no 2d context");
    this.ctx = ctx;
    this.engraver = new SheetStaff(el);
  }

  resize(): void {
    const dpr = fitCanvas(this.el);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  ribbonBarAt(): number | null {
    return null;
  }

  /** Nothing is spawned for a learn view: the step is drawn from its own notes. */
  visibleBeats(): VisibleWindow {
    return { behind: 0, ahead: 0 };
  }

  scrollLearn(_dx: number, dy: number): void {
    this.pending += dy;
  }

  draw(f: LaneFrame): void {
    const ctx = this.ctx;
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = f.palette.lane;
    ctx.fillRect(0, 0, W, H);
    const learn = f.learn;
    if (!learn?.score || learn.score.loopBeats <= 0) return;

    const mx = Math.max(MARGIN_X_MIN, Math.min(MARGIN_X, W * MARGIN_X_SHARE));
    const room = { top: learn.top + MARGIN_Y, bottom: H - learn.bottom - MARGIN_Y };
    const roomH = Math.max(1, room.bottom - room.top);
    const L = this.layoutFor(f, learn, learn.score, W - 2 * mx, roomH);
    if (L.lines.length === 0) return;
    const S = L.scale;

    // Scrolling: the wheel's asking, then the line being played kept in view.
    const max = Math.max(0, L.height * S - roomH);
    this.scroll = Math.max(0, Math.min(max, this.scroll + this.pending));
    this.pending = 0;
    const cur = learn.playhead === null ? null : this.lineAt(L, learn.playhead);
    if (L.scrolls && cur) {
      const want = scrollToShow(this.scroll, roomH, cur.boxTop * S, cur.boxBottom * S, max);
      this.scroll = f.reducedMotion || Math.abs(want - this.scroll) < 0.5
        ? want
        : this.scroll + (want - this.scroll) * FOLLOW;
    }
    const y0 = L.scrolls ? room.top - this.scroll : room.top + (roomH - L.height * S) / 2;

    const frame = this.keepPlates(f, L, dpr);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, learn.top, W, H - learn.top - learn.bottom);
    ctx.clip();
    // Each line from its plate, on whole device pixels so it is copied rather
    // than resampled.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    L.lines.forEach((line, i) => {
      const top = y0 + (line.boxTop - PLATE_PAD) * S;
      const bottom = y0 + (line.boxBottom + PLATE_PAD) * S;
      if (bottom < 0 || top > H) return;
      const plate = this.plate(L, frame, i, dpr);
      ctx.drawImage(
        plate,
        Math.round((mx + (line.indent + PLATE_X0) * S) * dpr),
        Math.round(top * dpr),
      );
    });

    // What moves: the rings under the notes the playhead is on, and the
    // playhead itself — LISTEN's, or the onset NOTE BY NOTE waits on.
    if (cur && learn.playhead !== null) {
      const lx = mx + cur.indent * S;
      const ly = y0;
      for (const line of L.lines) {
        ctx.setTransform(dpr * S, 0, 0, dpr * S, dpr * (mx + line.indent * S), dpr * ly);
        this.engraver.paintPageRings(ctx, frame, line, learn.playhead, learn.waiting ? { near: 1e-3 } : {});
      }
      const x = learnPlayheadX(cur, learn.playhead);
      const px = Math.round((lx + x * S) * dpr) / dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = f.palette.head;
      ctx.fillRect(
        px - PLAYHEAD_PX / 2,
        ly + (cur.top - PLAYHEAD_REACH) * S,
        PLAYHEAD_PX,
        (L.systemH + 2 * PLAYHEAD_REACH) * S,
      );
    }
    ctx.restore();

    // The scroll indicator, when there is more of the step than the pane.
    if (L.scrolls && max > 0) {
      const thumb = Math.max(24, (roomH * roomH) / (L.height * S));
      const t = room.top + (this.scroll / max) * (roomH - thumb);
      ctx.save();
      ctx.globalAlpha = THUMB_ALPHA;
      ctx.fillStyle = f.palette.txt3;
      ctx.beginPath();
      ctx.roundRect(W - THUMB_INSET - THUMB_W, t, THUMB_W, thumb, THUMB_W / 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // ------------------------------------------------------------- layout

  /**
   * Set the step on the pane, once for as long as the step, its key, its
   * staves and the pane's size stand. The engraver measures;
   * `engine/learn.ts` decides.
   */
  private layoutFor(f: LaneFrame, learn: LearnFrame, score: Score, width: number, roomH: number): Layout {
    const key = [
      score,
      learn.targets,
      learn.repeats,
      f.beatsPerBar,
      f.keyFifths,
      f.staves,
      width,
      roomH,
      learn.printed,
    ];
    const c = this.layout;
    if (c && key.every((k, i) => k === c.key[i])) return c;

    const bpb = Math.max(1, f.beatsPerBar);
    const bars = Math.max(1, Math.round(score.loopBeats / bpb));
    const instances = instancesOf(learn);
    const frame: LaneFrame = { ...f, score, passes: 1, instances, labelMode: "note", page: null, learn: null };
    const head = this.engraver.pageHeader(frame);
    const systemH = this.engraver.pageSystemHeight(frame);
    const numbered = bars > 2;
    const repeat = learn.repeats > 1;

    const natural = score.gap > 0 ? MIN_NOTE_GAP_PX / score.gap : 0;
    const sets = new Map<number, LearnLine[]>();
    const setAt = (scale: number) => {
      const held = sets.get(scale);
      if (held) return held;
      const set = learnLines({
        bars,
        beatsPerBar: bpb,
        natural,
        headerFirst: head.metre,
        header: head.plain,
        leads: (firstBar, n, px) => this.engraver.pageLeads(frame, score, firstBar * bpb, (firstBar + n) * bpb, px),
        contentW: width / scale,
      });
      sets.set(scale, set);
      return set;
    };
    // As printed: the lines spacing by time set, at the size they were chosen
    // for, and the notes moved along them — measured once, set per size.
    let columns: PrintColumn[][] | null = null;
    const printedAt = (scale: number): PrintedLine[] | null => {
      if (!learn.printed) return null;
      columns ??= barColumns(this.engraver.pageColumns(score), bpb, bars);
      const cols = columns;
      return learnPrintedLines({
        lines: setAt(scale),
        beatsPerBar: bpb,
        pace: score.gap > 0 ? score.gap : 1,
        columns: (bar) => cols[bar] ?? [],
        barline: this.engraver.pageBarline(),
        contentW: width / scale,
        // The step is written once and closed with a repeat sign: its dots
        // stand before the final barline, and the last note clears them.
        endInk: repeat ? this.engraver.pageRepeatInk() : 0,
      });
    };
    const stacks = new Map<number, { lines: Line[]; height: number }>();
    const stackAt = (scale: number) => {
      const held = stacks.get(scale);
      if (held) return held;
      const lines = this.linesOf(
        frame,
        score,
        setAt(scale),
        printedAt(scale),
        bpb,
        bars,
        systemH,
        numbered,
        repeat,
      );
      const last = lines[lines.length - 1];
      const out = { lines, height: last ? last.boxBottom : 0 };
      stacks.set(scale, out);
      return out;
    };
    const { scale, scrolls } = learnScale({
      heightAt: (s) => stackAt(s).height,
      squeezedAt: (s) => squeezed(setAt(s), natural),
      room: roomH,
    });
    const chosen = stackAt(scale);
    if (this.layout?.score !== score) this.scroll = 0;
    this.plates.clear();
    this.plateKey = [];
    return (this.layout = {
      key,
      score,
      repeats: learn.repeats,
      scale,
      scrolls,
      lines: chosen.lines,
      height: chosen.height,
      systemH,
      instances,
    });
  }

  /** The lines of a setting, stacked: each box the room its ink needs. */
  private linesOf(
    frame: LaneFrame,
    score: Score,
    set: readonly LearnLine[],
    printed: readonly PrintedLine[] | null,
    bpb: number,
    bars: number,
    systemH: number,
    numbered: boolean,
    repeat: boolean,
  ): Line[] {
    const spacings = set.map((l) => l.beatPx).sort((a, b) => a - b);
    const reach = this.engraver.barReach(score, bpb, spacings[Math.floor((spacings.length - 1) / 2)] ?? 1);
    let y = 0;
    return set.map((l, i) => {
      const start = l.firstBar * bpb;
      const end = (l.firstBar + l.bars) * bpb;
      const musicX = l.header;
      let x0: number;
      let endX: number;
      let beatPx = l.beatPx;
      const print = printed?.[i];
      if (print) {
        // As on a printed page: what the line keeps of these is its first
        // note and the pace it averages, for whoever asks without knowing.
        endX = print.barX[print.barX.length - 1];
        x0 = print.knots[0]?.x ?? musicX;
        beatPx = (endX - x0) / Math.max(1e-6, end - start);
      } else {
        const leads = this.engraver.pageLeads(frame, score, start, end, l.beatPx);
        x0 = musicX - LINE_START_INSET + leads.start;
        endX = x0 + (end - start) * l.beatPx - leads.end;
      }
      const final = l.firstBar + l.bars >= bars;
      let above = 0;
      let below = 0;
      for (let k = 0; k < l.bars; k++) {
        above = Math.max(above, reach.above[l.firstBar + k] ?? 0);
        below = Math.max(below, reach.below[l.firstBar + k] ?? 0);
      }
      const up = Math.max(
        above + INK_CLEAR,
        numbered ? BAR_NUMBER_ROOM : INK_CLEAR,
        final && repeat ? REPEAT_ROOM : 0,
      );
      const down = below + INK_CLEAR;
      const boxTop = y;
      const top = boxTop + up;
      const boxBottom = top + systemH + down;
      y = boxBottom + LINE_GAP;
      return {
        start,
        end,
        beatPx,
        x0,
        musicX,
        endX,
        printed: print,
        top,
        metre: i === 0,
        final,
        barNumber: numbered ? l.firstBar + 1 : null,
        barNumberPx: NUMBER_PX,
        repeatEnd: final && repeat,
        boxTop,
        boxBottom,
        indent: l.indent,
        right: endX + REPEAT_REACH,
      };
    });
  }

  /** The line a beat of the pattern is on. */
  private lineAt(L: Layout, beat: number): Line | null {
    let found: Line | null = null;
    for (const l of L.lines) if (beat >= l.start - 1e-6) found = l;
    return found;
  }

  // ------------------------------------------------------------- plates

  /**
   * The frame the plates are engraved with, and every plate thrown away when
   * what they were engraved in changes — the layout, the theme, the colour
   * mode. Nothing else on them changes: nothing is graded here.
   */
  private keepPlates(f: LaneFrame, L: Layout, dpr: number): LaneFrame {
    const key = [L, f.theme, f.colourMode, dpr, f.hueOrder, f.instrument, f.palette];
    if (!this.plateFrame || key.some((k, i) => k !== this.plateKey[i])) {
      this.plates.clear();
      this.plateKey = key;
      this.plateFrame = {
        ...f,
        score: L.score,
        passes: 1,
        instances: L.instances,
        labelMode: "note",
        page: null,
        learn: null,
      };
    }
    return this.plateFrame;
  }

  /** A line engraved into a canvas of its own, at the screen's scale. */
  private plate(L: Layout, frame: LaneFrame, i: number, dpr: number): HTMLCanvasElement {
    const held = this.plates.get(i);
    if (held) return held;
    const line = L.lines[i];
    const k = L.scale * dpr;
    const y0 = line.boxTop - PLATE_PAD;
    const y1 = line.boxBottom + PLATE_PAD;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil((line.right + PLATE_PAD - PLATE_X0) * k));
    canvas.height = Math.max(1, Math.ceil((y1 - y0) * k));
    const c = canvas.getContext("2d");
    if (c) {
      c.setTransform(k, 0, 0, k, -PLATE_X0 * k, -y0 * k);
      this.engraver.paintPageLine(c, frame, line);
      if (line.repeatEnd) {
        // How many times the run plays what is written once.
        c.font = `500 ${NUMBER_PX}px ${MONO}`;
        c.fillStyle = frame.palette.txt2;
        c.textAlign = "right";
        c.textBaseline = "alphabetic";
        c.fillText(`×${L.repeats}`, line.right, line.top - REPEAT_RISE);
        c.textAlign = "left";
      }
    }
    this.plates.set(i, canvas);
    return canvas;
  }
}

/**
 * One time round the step, as instances: none of them judged, so each wears
 * its colour as a note still to come, and the other hand's its grey.
 */
function instancesOf(learn: LearnFrame): NoteInstance[] {
  return learn.targets.map((t, index) => ({
    id: `0:${index}`,
    index,
    lane: t.lane,
    beat: t.beat,
    loopIndex: 0,
    time: 0,
    resolved: false,
    rating: null,
    accompaniment: t.accompaniment === true,
    hand: t.hand,
    duration: t.duration,
    endTime: 0,
    heldFrom: null,
    releasedAt: null,
    hold: null,
  }));
}
