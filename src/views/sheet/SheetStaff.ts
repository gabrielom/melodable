/**
 * Canvas renderer for the sheet view (handoff 10 §1).
 *
 * A third trainer mode beside the roll: the same run, drawn as real notation
 * on a treble staff, scrolling right-to-left onto a playhead. The roll draws a
 * note's length as a translucent bar; here the length *is* the note's shape,
 * which is the whole reason the mode exists.
 *
 * Horizontal only — notation has no vertical form — so the trainer disables
 * the orientation control while this is active.
 *
 * Same shape as `PadLanes` and `PianoRoll`: one class driven by the trainer's
 * single rAF loop, no Vue and no per-frame reactivity (invariant 6).
 *
 * **This file draws; it does not decide.** What is written — which figures,
 * tied to what, in which voice, with which stems, beams, rests, dots and
 * accidentals — is the score (`engine/score.ts`), worked out once for the
 * whole pattern and unit-tested there. Here that score is laid over the run:
 * each pass of the pattern is drawn from it, and a notehead takes its colour
 * from the note instance it stands for.
 */

import {
  ACCIDENTAL,
  ACCIDENTAL_EM_BEARING,
  ACCIDENTAL_EM_CENTRE,
  BRACE,
  BRACE_INK_EM,
  CLEF_BASS,
  CLEF_INK_EM,
  CLEF_REF_EM,
  CLEF_STEP_OFFSET,
  CLEF_TREBLE,
  FIGURE_BEAMS,
  FLAG,
  FLAG_EM_TIP,
  NOTEHEAD_EM_CENTRE,
  NOTEHEAD_EM_HALF_WIDTH,
  NOTEHEAD_EM_HEIGHT,
  REST_GLYPH,
  REST_SEAT,
  WHOLE_NOTE,
  WHOLE_NOTE_EM,
  barlineLead,
  bassSignatureMarks,
  degreeRowDrop,
  degreeRowFit,
  ledgerSteps,
  sheetPxPerBeat,
  signatureMarks,
  spell,
  stemTip,
  tieSpan,
  type Clef,
  type DegreeSetting,
  type Figure,
  type SignatureMark,
} from "@/engine/notation";
import {
  MONO,
  RIBBON_H,
  type RibbonHits,
  SANS,
  WRONG_DOT_R,
  fitCanvas,
  gridBeatRange,
  paintRibbon,
  ribbonBarAt,
  noteInk,
  paintCountIn,
  paintWrong,
  pxPerBeat,
} from "@/views/lane-geometry";
import { hueOf, readableInk } from "@/engine/theme";
import type { LaneFrame, LaneRenderer, VisibleWindow } from "@/views/lane-frame";
import type { NoteInstance } from "@/engine/scoring";
import type { Score, ScoreBeam, ScoreChord, ScoreHead } from "@/engine/score";
import { staffOf } from "@/engine/hands";
import { neighbourTies, printedX, type PrintBarline, type PrintedLine, type PrintTie } from "@/engine/page-layout";

/** Distance between two staff lines — every other measurement scales off it. */
const SPACE = 17;
const HALF_SPACE = SPACE / 2;
const LINE_W = 1.4;
const STAFF_H = SPACE * 4;

/**
 * The clef's own column: five short staff lines, then a rule.
 *
 * This is the width with no key signature. A signature widens it — the column
 * holds clef, key and metre, and the music starts after all three — so the
 * track origin is `this.gutter`, computed per frame, and not this constant.
 */
const CLEF_GUTTER = 92;
const CLEF_RULE_W = 1;

/**
 * The grand staff: a bass staff under the treble one, for music played with
 * both hands (`staffPlan`).
 *
 * The gap is **five spaces**. It was four — one staff height — and the page
 * is wider: the printed Lavoe transcription sets its staves 5.7 and 5.8
 * spaces apart on the systems measured, and five is the least an engraver's
 * default leaves before it starts stretching to fill a page. What the fifth
 * space buys is in the middle of every bar of a montuno: the left hand
 * reaches three spaces above its staff, and the right hand's down-stems and
 * their beam hang below the other; at four they met.
 *
 * The two staves are **not** diatonically continuous across the gap — E4 and
 * A3 are four steps apart but sit more than a staff height apart on the page
 * — so every note is placed against its own staff's bottom line and never on
 * one long ladder.
 */
const GRAND_GAP = SPACE * 5;
/** The least room kept between the score's outermost ink and the field's edge. */
const SYSTEM_MARGIN = SPACE / 2;

/**
 * Which line each clef names, as a **step** above its own staff's bottom line
 * — G4 is the treble's second line, F3 the bass's fourth. Steps, not spaces:
 * a step is half a space, like every other position in this file.
 */
const CLEF_LINE = { treble: 2, bass: 6 } as const;

/** The brace's column: where its ink starts, and the tail after it. */
const BRACE_X = 6;
const BRACE_TAIL = 6;
/** Its span is fixed, so its drawn width is a constant. */
const BRACE_SPAN = STAFF_H * 2 + GRAND_GAP;
const BRACE_W = BRACE_X + BRACE_SPAN * (BRACE_INK_EM.x1 - BRACE_INK_EM.x0);
/** The rule down the system's left edge, this far clear of the brace. */
const BRACE_RULE_GAP = 4;

/**
 * Where the signature starts, and the gap it leaves before the metre.
 *
 * The clef is drawn at `CLEF_X` and the first accidental has to start clear of
 * its ink (`CLEF_INK_EM`, measured off the font) — which is **not the same for
 * the two clefs**. One staff or two, the signature clears whichever clefs are
 * actually drawn, so a grand staff pushes it, and the gutter behind it, a few
 * pixels right. Change the staff size and these re-derive themselves.
 */
const CLEF_X = 10;
const SIG_GAP = 3.4;
const SIG_TAIL = 8;
/** The signature's offset within the clef column, clear of the widest clef drawn. */
const sigStart = (clefs: readonly Clef[]): number =>
  CLEF_X +
  Math.max(...clefs.map((c) => CLEF_INK_EM[c])) * (SPACE / NOTEHEAD_EM_HEIGHT) +
  SIG_GAP;
/** 58px, which is the number this file carried by hand before it was derived. */
const SIG_X0 = sigStart(["treble"]);
/** Accidentals are drawn smaller than a notehead, in the signature and before a note. */
const ACCIDENTAL_SCALE = 0.62;

const BARLINE_W = 1.8;
/**
 * A barline stands **before** its bar's first note, as on the page — it ran
 * straight through that note, because both were drawn at the bar's first
 * beat. Measured off the printed Lavoe transcription (a 23.5px staff space at
 * 300dpi): the line is `1.23` spaces clear of a plain notehead, and `0.34`
 * clear of an accidental where the note has one — which comes to nearly the
 * same place, the accidental fitting in the room a plain note leaves. That is
 * where the line goes when the music before it leaves room; where it does
 * not, see `barlineLead`.
 */
const BARLINE_HEAD_CLEAR = SPACE * 1.23;
const BARLINE_ACCIDENTAL_CLEAR = SPACE * 0.34;
/**
 * The run's last barline is the page's final one: a thin line and a thick
 * one. Their proportions are the page's too — the thick line `2.75` times the
 * thin, `0.38` of a space after it — on this staff's own line weight.
 */
const FINAL_BAR_W = BARLINE_W * 2.75;
const FINAL_BAR_GAP = SPACE * 0.38;
/** Beat hairlines run this much past the staff, top and bottom. */
const GRID_OVERHANG = 10;
/** The playhead runs further still, so it reads over the notes. */
const PLAYHEAD_W = 2;
const PLAYHEAD_OVERHANG = 26;

/** How long a ledger line is, through a stemmed note's head; a whole note's is wider, and so is its ledger. */
const LEDGER_LEN = 30;
const LEDGER_W = 2.6;

/**
 * Where an accidental starts, left of the column it belongs to, and how far
 * each further column of them steps out (`ScoreHead.accidentalColumn`).
 */
const ACCIDENTAL_X = SPACE * 1.5;
const ACCIDENTAL_COLUMN = SPACE * 0.75;

/**
 * Augmentation dot: the font's own is a combining mark with no advance, so it
 * is drawn.
 *
 * `DOT_CLEAR` is measured from the notehead's **right edge**, not its centre.
 * It was 7px from the centre, and a head's half-width is 9.88px at this staff
 * size — so every dot was drawn inside the note it belonged to. Nothing caught
 * it because a dotted figure needs an onset gap of exactly 1.5 beats and the
 * built-in lessons have none.
 */
const DOT_R = 2.5;
const DOT_CLEAR = 5;

/**
 * Beamed groups are assembled, not glyphs — the font has no beam.
 *
 * The stem and the stub are the catalogue's, scaled off its own 12.5px staff
 * space to ours. **The beam is not**: at `4.2px` it was `0.247` of a staff
 * space, and the printed Lavoe transcription measures `0.553` — at 600dpi,
 * where its space is 47px, its beams are 26px. Less than half weight is why a
 * bar that should read as one solid stroke came out a tangle of hairlines.
 * Held as a ratio so it survives a change of `SPACE`.
 *
 * The **separation** between stacked beams is the one number not measured
 * here: that piece is quavers throughout and has no stacked beams in it, so
 * it takes the standard `0.25` of a space. `BEAM_GAP` is beam-to-beam, which
 * is the beam plus that separation.
 *
 * This is weight only. The catalogue still governs which figure is drawn and
 * what its shape is, and every other rule on the staff — staff lines, stems,
 * barlines, ledgers — is deliberately untouched.
 */
const STEM_W = 1.8;
const BEAM_H = SPACE * 0.553;
const BEAM_GAP = SPACE * (0.553 + 0.25);
const BEAM_STUB = 11;

/** Where a chord's own stem ends, as a step on its staff. */
const chordTip = (chord: ScoreChord): number =>
  stemTip(
    chord.heads.map((h) => h.step),
    chord.up,
    { flags: FIGURE_BEAMS[chord.figure] },
  );

/** Where every stem under a beam ends: the line its outermost stroke is drawn on. */
const beamTip = (score: Score, beam: ScoreBeam): number =>
  stemTip(
    beam.chords.flatMap((i) => score.chords[i].heads.map((h) => h.step)),
    beam.up,
    { stack: (BEAM_H + (beam.depth - 1) * BEAM_GAP) / SPACE },
  );

/**
 * A tie: a thin crescent from one head to the next, the same note held on.
 *
 * It starts and ends `TIE_GAP` clear of the heads, `TIE_RISE` off their centre
 * line on the side it curves to, and bows a little more the longer it is, up
 * to `TIE_BOW_MAX`. `TIE_SWELL` is how far apart the two edges' control
 * points sit, which leaves the crescent about 2px thick at its middle.
 */
const TIE_GAP = 3;
const TIE_RISE = HALF_SPACE * 0.9;
const TIE_BOW_MIN = 3;
const TIE_BOW_RATE = 0.08;
const TIE_BOW_MAX = SPACE * 0.7;
const TIE_SWELL = 3;
/**
 * How far a tie's curve gets toward its control points: three quarters, which
 * is where a cubic with both of them at one height peaks.
 */
const TIE_CREST = 0.75;

/** Soft highlight behind the note being played right now. */
const HIGHLIGHT_R = 13;
const HIGHLIGHT_ALPHA = 0.2;
/** How long before a note is due it is highlighted, and how long after, in beats. */
const HIGHLIGHT_NEAR = 0.25;

/**
 * Where the playhead sits across the track.
 *
 * A third along, not the middle the roll uses: reading notation is reading
 * *ahead*, so the mode wants more of what is coming than of what has gone.
 * Taken from the frames, where the playhead is at x=432 with a 92px clef
 * gutter in a 1164px panel — 31.7% of the track, which this rounds.
 */
const PLAYHEAD_FRAC = 1 / 3;

/**
 * The degree row: 12px bold mono, its centre 35px below the bottom staff line.
 * Both read off the frames — the row's box sits 28px below the line and is
 * 14px tall.
 *
 * That is where it goes when the music leaves room for it, and the frames'
 * music does. A note a few ledger lines down does not: A3 puts its notehead
 * *centre* 34px below the bottom line, one pixel off the row's own centre, so
 * the note and the digit naming it are drawn on top of each other. Below C4
 * the row is pushed clear instead — the same trade `sheetPxPerBeat` makes for
 * the zoom, which is the design's number unless the material collides with it
 * and then the smallest move that clears.
 */
const DEGREE_SIZE = 12;
const DEGREE_DROP = 35;
/**
 * Between the lowest ink the lesson can draw and the top of the digit's box.
 *
 * Derived from the handoff's own drop rather than picked: 35 puts the row's
 * box 29px below the line, and a C4 — one ledger down, much the commonest note
 * under the staff — bottoms out at 25.5. So the design's number *is* 3.5px of
 * clearance at C4, and using that leaves every lesson it drew exactly where it
 * drew them. Only music that goes lower than the design's own moves the row.
 */
const DEGREE_CLEAR = 3.5;
/** Between two digits of one chord. */
const DEGREE_GAP = 4;
/**
 * The least the row is squeezed to where the lesson's chords stand too close
 * for the design's setting — see `degreeRowFit`. Half the design's gap, and
 * three quarters of its type.
 */
const DEGREE_LEAST: DegreeSetting = { size: 9, gap: 2 };

const MUSIC = '"Noto Music", serif';
/** The metre's figures, set in the app's own type rather than the music font's. */
const METRE_FONT = `600 ${SPACE * 1.5}px ${SANS}`;
/** How far the metre's centre stands in from the end of the scrolling sheet's gutter. */
const METRE_INSET = 24;

/**
 * A page's line, beyond the staff: the bar number over its first bar, in the
 * bar's own small type, standing above the clef as a printed part has it.
 */
const BAR_NUMBER_FONT = `500 22px ${MONO}`;
/**
 * An end repeat's dots, before the final barline's thin line: the design's
 * (turn 14), a little over half a space in from the line and a fifth of a
 * space across, the size of a printed repeat dot.
 */
const REPEAT_DOT_X = SPACE * 0.56;
const REPEAT_DOT_R = SPACE * 0.21;
const BAR_NUMBER_RISE = 34;
/** After the metre on a page's first line, before its music. */
const PAGE_METRE_TAIL = 7;

/** A notehead on the canvas, and the instance that inks it. */
interface PlacedHead {
  inst: NoteInstance;
  /** Centre of the head. */
  x: number;
  y: number;
  ink: string;
}

/** A chord of the score, placed on the canvas for one pass of the pattern. */
interface Placed {
  chord: ScoreChord;
  /** The x of its beat — where everything struck at that beat lines up. */
  column: number;
  /** Centre of its heads that have not flipped: the column, unless the chord stepped aside. */
  x: number;
  /** Half the width of one of its heads. */
  half: number;
  /** Index for index with `chord.heads`. */
  heads: PlacedHead[];
  /** What its stem, flag and beam wear: the ink of the head the stem starts at. */
  ink: string;
}

/** What `barEdges` works out for one score at one zoom. */
interface BarEdges {
  score: Score;
  beatPx: number;
  /** Bars in the pattern. */
  bars: number;
  /** Per bar: how far left of its first beat the ink there reaches; -Infinity with none. */
  ink: number[];
  /** Per bar: the same for its accidentals; 0 with none. */
  accidental: number[];
  /** Per bar, and one more for the pattern's end: how near its first beat the ink before it comes. */
  room: number[];
}

/** How far a score's ink goes outside its staves — see `reach`. */
interface Reach {
  score: Score;
  beatPx: number;
  /** Above the top staff's top line, in pixels; 0 when nothing leaves it. */
  above: number;
  /** Below the bottom staff's bottom line. */
  below: number;
}

/** A glyph's ink about its pen, in pixels: either side of it, and above and below its baseline. */
interface GlyphInk {
  left: number;
  right: number;
  up: number;
  down: number;
}

/**
 * The staves this frame is drawing, and where a step lands on each.
 *
 * One object so the drawing code never has to ask "grand or not" again: it
 * asks where a step goes and gets an answer either way.
 */
interface System {
  /** The staves, top to bottom: their clef, top line and bottom line. */
  staves: readonly { clef: Clef; top: number; bottom: number }[];
  /** The whole system's extent, for the grid, the barlines and the playhead. */
  top: number;
  bottom: number;
  /** Canvas y of the degree row's centre, under the lowest staff. */
  degreeRow: number;
  /**
   * Canvas y of a step on staff `staff`, counted from that staff's own bottom
   * line — the coordinates the score writes in. The staves of a grand staff
   * are not one ladder, so there is no y for a step without its staff.
   */
  y(staff: number, step: number): number;
  /**
   * Canvas y of a **pitch** on staff `staff`, spelled in a key. For the few
   * things drawn that are not in the score: a strike that hit nothing, and
   * the lesson's lowest note when the degree row is placed.
   */
  yOfPitch(staff: number, pitch: number, keyFifths: number): number;
}

/**
 * One line of a page, as `PageView` lays it out: in page units, x from the
 * left edge of the page's text block and y from the top of the page.
 */
export interface PageLine {
  /** The run beat the line starts on, and the one it ends before. */
  start: number;
  end: number;
  /** Pixels a beat along this line — each line is justified on its own. */
  beatPx: number;
  /** The x of the line's first beat. */
  x0: number;
  /** Where the music begins, after the header — it is clipped there. */
  musicX: number;
  /** The x of the closing barline's centre. */
  endX: number;
  /** The y of the top staff's top line. */
  top: number;
  /** Whether the header carries the metre: the run's first line only. */
  metre: boolean;
  /** The run's last line, which closes with the final barline. */
  final: boolean;
  /** The number of its first bar, counted from 1, or null for none. */
  barNumber: number | null;
  /** The bar number's size in line units, where a page's is 22. */
  barNumberPx?: number;
  /**
   * The final barline as an end repeat, two dots in the middle spaces of each
   * staff before it: the learn view writes a step once and says how many
   * times the run plays it.
   */
  repeatEnd?: boolean;
  /**
   * Set as printed (turn 13): where each of its beats stands, through its
   * notes' own places, and its barlines. Absent on a line spaced by time,
   * where a beat is `x0 + (beat - start) * beatPx` and every barline stands
   * its lead before its bar's first note.
   */
  printed?: PrintedLine;
}

/** How far above and below its staves a page's line may draw before it is clipped. */
const PAGE_CLIP = SPACE * 12;

export class SheetStaff implements LaneRenderer {
  private ctx: CanvasRenderingContext2D;
  private window: VisibleWindow = { behind: 0, ahead: 0 };
  /** Left column's width this frame: brace, clef, key signature and metre. */
  private gutter = CLEF_GUTTER;
  /** The brace's own column in front of the clef, or 0 with one staff. */
  private braceW = 0;
  /** Where the signature starts inside the clef column, this frame. */
  private sigX0 = SIG_X0;
  /**
   * The frame's instances by pass and by place in the pattern, which is how a
   * head of the score finds the one that inks it. Rebuilt only when the list
   * changes — the scorer grows it as repeats spawn and replaces it on a prune.
   */
  private byPass: {
    list: readonly NoteInstance[];
    length: number;
    map: Map<number, NoteInstance[]>;
  } | null = null;
  /** Each lane's place in the frame's hue order, for the same reason. */
  private hues: { order: readonly number[]; map: Map<number, number> } | null = null;
  /**
   * Where the score's ink stands either side of each of its barlines — see
   * `barEdges` — by zoom. The scrolling sheet asks at one zoom; a page asks at
   * one per line, every line being justified to the page's width.
   */
  private edges: { score: Score; byPx: Map<number, BarEdges> } | null = null;
  /** How far the score's ink goes outside its staves — see `reach`. */
  private reached: Reach | null = null;
  /** Glyphs' ink, measured off the font once each — see `glyphInk`. */
  private inks = new Map<string, GlyphInk>();
  /** How the degree row is set for the score on the lane — see `degreeSetting`. */
  private degrees: {
    score: Score;
    beatPx: number;
    advance: number;
    setting: DegreeSetting;
  } | null = null;

  constructor(private readonly el: HTMLCanvasElement) {
    const ctx = el.getContext("2d");
    if (!ctx) throw new Error("SheetStaff: no 2d context");
    this.ctx = ctx;
  }

  resize(): void {
    const dpr = fitCanvas(this.el);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Where the ribbon's blocks landed in the last paint. */
  private ribbon: RibbonHits | null = null;

  ribbonBarAt(x: number, y: number): number | null {
    return ribbonBarAt(this.ribbon, x, y);
  }

  visibleBeats(): VisibleWindow {
    return this.window;
  }

  // ------------------------------------------------------------ the page
  //
  // The page view (`PageView`) engraves each line of a page with this class,
  // so a page is written by exactly the code that writes the scrolling staff.
  // These are the only ways in: what a line's header measures, where its
  // barlines stand, how far its bars' ink reaches, and the line itself.

  /**
   * The clef column a page's line starts with, for a frame's key and staves:
   * its width without the metre, and with it — the run's first line — and
   * where the metre's centre stands, which is where the scrolling sheet's
   * gutter puts it.
   */
  pageHeader(f: LaneFrame): { plain: number; metre: number } {
    const marks = this.column(f);
    const metreX = this.gutter - METRE_INSET;
    const ctx = this.ctx;
    ctx.save();
    ctx.font = METRE_FONT;
    const half =
      Math.max(ctx.measureText(String(f.beatsPerBar)).width, ctx.measureText("4").width) / 2;
    ctx.restore();
    return {
      plain: this.braceW + this.sigX0 + this.signatureWidth(marks),
      metre: metreX + half + PAGE_METRE_TAIL,
    };
  }

  /**
   * How far before its first note a page's line starts, and how far before
   * the bar after its last note its closing barline stands, at a spacing.
   *
   * The start is the lead a barline would have there with nothing before it
   * to stand clear of, since the bar before is on the line above and no
   * barline is drawn: the first note keeps the room it has after any other
   * barline. The end is the barline's own place, as on the scrolling staff.
   */
  pageLeads(
    f: LaneFrame,
    score: Score,
    start: number,
    end: number,
    beatPx: number,
  ): { start: number; end: number } {
    const edges = this.barEdges(score, f.beatsPerBar, beatPx);
    return { start: this.leadOf(edges, start, f, true), end: this.leadOf(edges, end, f) };
  }

  /** A system of the frame's staves, top line to bottom line. */
  pageSystemHeight(f: LaneFrame): number {
    return systemHeight(f.staves.clefs);
  }

  /** Where a pitch sits on a page's line whose top line is at `top` — for a strike that hit nothing. */
  pagePitchY(f: LaneFrame, top: number, pitch: number): number {
    const sys = systemAt(f.staves.clefs, top, DEGREE_DROP);
    return sys.yOfPitch(staffOf(f.staves, undefined, pitch), pitch, f.keyFifths);
  }

  /**
   * One line of a page into `ctx`, in page units: the staff lines, the
   * header, the bar number, the barlines and the music — and nothing that
   * moves with the playhead. No hairline stands on the beat: a page is
   * notation, and time on it is the playhead's alone.
   *
   * `f` is the page's frame: its score is the lesson's own pattern, its
   * passes are the run's, and its instances say how each note is inked. A
   * tie leaving the line runs off its end and one arriving runs in from the
   * clefs, as a printed part breaks them; nothing else of the bars either
   * side is drawn (`music`).
   */
  paintPageLine(ctx: CanvasRenderingContext2D, f: LaneFrame, line: PageLine): void {
    const saved = this.ctx;
    this.ctx = ctx;
    try {
      const score = f.score;
      const marks = this.column(f);
      const sys = systemAt(f.staves.clefs, line.top, DEGREE_DROP);
      const p = f.palette;
      const closing = line.final
        ? BARLINE_W / 2 + FINAL_BAR_GAP + FINAL_BAR_W
        : BARLINE_W / 2;
      const right = line.endX + closing;
      // The staff lines start at the system's rule — there is no gutter on a
      // page — or at the very edge of a single staff, which has none.
      const ruleX = sys.staves.length > 1 ? BRACE_W + BRACE_RULE_GAP : 0;
      for (const st of sys.staves) this.staffLines(ctx, ruleX, right - ruleX, st.top, p.txt3);
      this.header(f, marks, sys, line.metre ? this.gutter - METRE_INSET : null);

      if (line.barNumber !== null) {
        ctx.font = line.barNumberPx ? `500 ${line.barNumberPx}px ${MONO}` : BAR_NUMBER_FONT;
        ctx.fillStyle = p.txt3;
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        ctx.fillText(String(line.barNumber), this.braceW + CLEF_X, line.top - BAR_NUMBER_RISE);
      }

      const printed = line.printed;
      const xOfBeat = printed
        ? (b: number) => printedX(printed, b)
        : (b: number) => line.x0 + (b - line.start) * line.beatPx;
      const rule = (x: number, w: number) =>
        ctx.fillRect(x - w / 2, sys.top, w, sys.bottom - sys.top + LINE_W / 2);
      ctx.fillStyle = p.txt3;
      // Every bar after the line's first opens with a barline; the first opens
      // with the header instead. Printed, the layout has placed them already.
      if (printed) {
        for (let i = 1; i < printed.barX.length - 1; i++) rule(printed.barX[i], BARLINE_W);
      } else {
        const edges = score ? this.barEdges(score, f.beatsPerBar, line.beatPx) : null;
        for (let b = line.start + f.beatsPerBar; b < line.end - 1e-6; b += f.beatsPerBar) {
          rule(xOfBeat(b) - this.leadOf(edges, b, f), BARLINE_W);
        }
      }
      rule(line.endX, BARLINE_W);
      if (line.final) rule(line.endX + BARLINE_W / 2 + FINAL_BAR_GAP + FINAL_BAR_W / 2, FINAL_BAR_W);
      if (line.final && line.repeatEnd) {
        // An end repeat: a dot in the second and third spaces of each staff,
        // before the thin line.
        ctx.beginPath();
        for (const st of sys.staves) {
          for (const k of [1.5, 2.5]) {
            ctx.moveTo(line.endX - REPEAT_DOT_X + REPEAT_DOT_R, st.top + k * SPACE);
            ctx.arc(line.endX - REPEAT_DOT_X, st.top + k * SPACE, REPEAT_DOT_R, 0, Math.PI * 2);
          }
        }
        ctx.fill();
      }

      if (score) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(line.musicX, sys.top - PAGE_CLIP, right - line.musicX, sys.bottom - sys.top + 2 * PAGE_CLIP);
        ctx.clip();
        this.window = { behind: 0, ahead: line.end - line.start };
        // Never a highlight here — that moves, and is `paintPageRings`'s.
        this.music(
          { ...f, absBeat: line.start, now: -Infinity, labelMode: "note" },
          score,
          xOfBeat,
          sys,
          line.beatPx,
          {
            start: line.start,
            end: line.end,
            barMiddle: printed ? (b) => this.printedBarMiddle(printed, b, f.beatsPerBar, xOfBeat) : undefined,
          },
        );
        ctx.restore();
      }
    } finally {
      this.ctx = saved;
    }
  }

  /**
   * The soft ring behind every note under the playhead that is still to be
   * struck, on a page's line: the scrolling staff's highlight, drawn over the
   * line rather than into it, because it is the one part of a line that
   * moves with the playhead.
   *
   * As long before a note is due as on that staff, whatever stands between
   * the two — the end of a repeat, or of the line, so the playhead's own line
   * is not the only one to ask. NOTE BY NOTE rings the one beat it waits on
   * (`near`), and going round a loop region only what is in it is played
   * (`region`).
   */
  paintPageRings(
    ctx: CanvasRenderingContext2D,
    f: LaneFrame,
    line: PageLine,
    runBeat: number,
    o: { near?: number; region?: { from: number; to: number } | null } = {},
  ): void {
    const score = f.score;
    if (!score || score.loopBeats <= 0) return;
    const { near = HIGHLIGHT_NEAR, region } = o;
    const from = Math.max(line.start, region?.from ?? 0);
    const to = Math.min(line.end, region?.to ?? Infinity);
    if (runBeat + near < from || runBeat - near >= to) return;
    const loop = score.loopBeats;
    const byPass = this.instancesByPass(f.instances);
    const saved = this.ctx;
    this.ctx = ctx;
    try {
      const size = SPACE / NOTEHEAD_EM_HEIGHT;
      const hues = this.hueIndex(f.hueOrder);
      const sys = systemAt(f.staves.clefs, line.top, DEGREE_DROP);
      const last = Math.min(f.passes - 1, Math.floor((runBeat + near) / loop));
      for (let pass = Math.max(0, Math.floor((runBeat - near) / loop)); pass <= last; pass++) {
        const insts = byPass.get(pass);
        if (!insts) continue;
        for (const chord of score.chords) {
          const beat = pass * loop + chord.beat;
          if (beat < runBeat - near) continue;
          if (beat > runBeat + near) break;
          if (!chord.struck || beat < from || beat >= to) continue;
          const x = line.printed ? printedX(line.printed, beat) : line.x0 + (beat - line.start) * line.beatPx;
          const placed = this.place(f, chord, x, sys, insts, hues, size);
          if (!placed) continue;
          for (const g of placed.heads) if (!g.inst.resolved && !g.inst.accompaniment) this.ring(g);
        }
      }
    } finally {
      this.ctx = saved;
    }
  }

  /**
   * What a page set as printed needs measured (turn 13): every beat of the
   * score something is drawn at, with how far its ink reaches either side —
   * the heads, the accidentals before them, and a dot, a flag or a head on
   * the far side of the stem after. Pattern beats, ascending. A bar's own
   * rest is not here: it stands in the middle of its bar, not on a beat.
   *
   * `tie` is on a column a tie leaves for the very next one: where that tie
   * starts, right of the beat — its head's far edge, or its dots' (`tieSpan`).
   * The two columns must leave a tie room between them, and only this says
   * from where. A tie that passes over a column on its way has all the room
   * that column takes.
   */
  pageColumns(score: Score): { beat: number; head: number; accidental: number; right: number; tie?: number }[] {
    const size = SPACE / NOTEHEAD_EM_HEIGHT;
    interface Column {
      beat: number;
      head: number;
      accidental: number;
      right: number;
      tie?: number;
    }
    const keyOf = (beat: number) => Math.round(beat * 1e6);
    const byBeat = new Map<number, Column>();
    const put = (beat: number, head: number, accidental: number, right: number) => {
      const c = byBeat.get(keyOf(beat));
      if (!c) byBeat.set(keyOf(beat), { beat, head, accidental, right });
      else {
        c.head = Math.max(c.head, head);
        c.accidental = Math.max(c.accidental, accidental);
        c.right = Math.max(c.right, right);
      }
    };
    /** Every tie between two chords, and where it starts; which of them count is the layout's (`neighbourTies`). */
    const ties: PrintTie[] = [];
    for (const chord of score.chords) {
      const ink = this.chordInk(chord, size);
      put(chord.beat, ink.left, ink.accidental, Math.max(ink.right, this.flagReach(chord, size)));
      const half = this.halfWidth(chord, size);
      for (const h of chord.heads) {
        if (h.tieTo < 0) continue;
        const next = score.chords[h.tieTo];
        if (!next.heads.some((x) => x.note === h.note)) continue;
        const start = chord.dotted ? this.dotReach(chord, half) + DOT_R : this.headX(chord, h, 0, size) + half;
        ties.push({ from: chord.beat, to: next.beat, start });
      }
    }
    for (const r of score.rests) {
      if (r.wholeBar) continue;
      const half = this.restHalf(r.figure, size);
      put(r.beat, half, 0, half);
    }
    const columns = [...byBeat.values()].sort((a, b) => a.beat - b.beat);
    neighbourTies(
      columns.map((c) => c.beat),
      ties,
    ).forEach((start, i) => {
      if (start !== undefined) columns[i].tie = start;
    });
    return columns;
  }

  /** What a barline keeps clear of, for a page set as printed: the same as on the staff (`leadOf`). */
  pageBarline(): PrintBarline {
    return {
      width: BARLINE_W,
      headClear: BARLINE_HEAD_CLEAR,
      accidentalClear: BARLINE_ACCIDENTAL_CLEAR,
      plainHead: (SPACE / NOTEHEAD_EM_HEIGHT) * NOTEHEAD_EM_HALF_WIDTH,
    };
  }

  /**
   * How far before the final barline an end repeat's dots reach, for a step
   * set as printed: the last note keeps clear of them (`setPrintedLines`'s
   * `endInk`).
   */
  pageRepeatInk(): number {
    return REPEAT_DOT_X + REPEAT_DOT_R;
  }

  /**
   * Where a bar's own rest stands on a printed line: half way between the
   * bar's barlines, as it does between the beats either end of a bar spaced
   * by time. A bar off the line (drawn to be clipped) is placed by time.
   */
  private printedBarMiddle(
    line: PrintedLine,
    beat: number,
    beatsPerBar: number,
    xOfBeat: (b: number) => number,
  ): number {
    const j = Math.round((beat - line.start) / beatsPerBar);
    if (j < 0 || j >= line.barX.length - 1) return xOfBeat(beat + beatsPerBar / 2);
    return (line.barX[j] + line.barX[j + 1]) / 2;
  }

  /**
   * Lay out the clef column for a frame — the brace's width, where the key
   * starts, and the whole gutter — and return the key's marks.
   */
  private column(f: LaneFrame): readonly SignatureMark[] {
    // The key signature lives in the gutter, so it sets the track's origin.
    const marks = signatureMarks(f.keyFifths);
    const grand = f.staves.clefs.length > 1;
    // The brace takes a column of its own in front of the clef rather than
    // sitting on top of it, so the gutter grows by exactly its width — and by
    // the few pixels the wider bass clef pushes the signature, so the metre
    // keeps the clearance the design's 92 gave it.
    this.braceW = grand ? BRACE_W + BRACE_TAIL : 0;
    this.sigX0 = sigStart(f.staves.clefs);
    this.gutter =
      CLEF_GUTTER + (this.sigX0 - SIG_X0) + this.braceW + this.signatureWidth(marks);
    return marks;
  }

  draw(f: LaneFrame): void {
    const ctx = this.ctx;
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    ctx.clearRect(0, 0, W, H);
    // A click answers to the blocks on screen, and there may be none now.
    this.ribbon = null;

    const marks = this.column(f);
    const trackX = this.gutter;
    const trackW = Math.max(1, W - trackX);

    // The staff sits above the space the keyboard leaves, centred in what is
    // left rather than pinned, so the view breathes at any window height. The
    // ribbon takes a band off the bottom before that centring happens.
    const ribbon = f.chords.length > 0 ? RIBBON_H : 0;
    const fieldH = H - ribbon;

    // Zoom: the roll's five bars unless the score's closest pair would
    // collide at that scale, in which case zoom in until it clears (§1.7) —
    // a quick note passing through asking for less room than the rest.
    const rollPx = pxPerBeat(trackW, f.beatsPerBar);
    const beatPx = sheetPxPerBeat(f.score?.gap ?? 0, rollPx);

    const sys = this.system(f, fieldH, f.score ? this.reach(f.score, beatPx) : null);

    const hitX = trackX + trackW * PLAYHEAD_FRAC;
    const xOfBeat = (beat: number) => hitX + (beat - f.absBeat) * beatPx;

    this.window = {
      behind: (hitX - trackX) / beatPx,
      ahead: (W - hitX) / beatPx,
    };

    const p = f.palette;

    this.grid(f, trackX, W, sys, xOfBeat, beatPx);
    for (const st of sys.staves) this.staffLines(ctx, trackX, W - trackX, st.top, p.txt3);
    if (f.score) this.music(f, f.score, xOfBeat, sys, beatPx);

    // A wrong strike, on the staff line of the note actually played. Notation
    // has a place for every pitch, so this one is never homeless the way a
    // lane outside the roll's range is.
    for (const m of f.wrongMarks) {
      const beat = f.absBeat + (m.time - f.now) / f.secPerBeat;
      const y = sys.yOfPitch(staffOf(f.staves, undefined, m.lane), m.lane, f.keyFifths);
      paintWrong(ctx, xOfBeat(beat), y, WRONG_DOT_R, p.rating.miss, p.lane);
    }

    this.historyFade(f, trackX, hitX, fieldH);

    this.clefGutter(f, marks, sys);

    if (ribbon > 0) {
      this.ribbon = paintRibbon(ctx, {
        chords: f.chords,
        passes: f.passes,
        beatsPerBar: f.beatsPerBar,
        absBeat: f.absBeat,
        fromBeat: f.absBeat - this.window.behind,
        toBeat: f.absBeat + this.window.ahead,
        keyFifths: f.keyFifths,
        overridden: f.chordOverrides,
        xOfBeat,
        palette: p,
        theme: f.theme,
        x: 0,
        w: W,
        y: fieldH,
        // Sheet's label column is inside the canvas — the clef gutter — so
        // the ribbon's own label lines up with it.
        gutter: trackX,
      });
    }

    // Playhead last of the chrome, so it reads over the notation.
    ctx.fillStyle = p.head;
    ctx.fillRect(
      Math.round(hitX) - PLAYHEAD_W / 2,
      sys.top - PLAYHEAD_OVERHANG,
      PLAYHEAD_W,
      // Carried down through the ribbon when there is one, so the strip and
      // the staff can never look like they disagree about where you are.
      ribbon > 0
        ? H - (sys.top - PLAYHEAD_OVERHANG)
        : sys.bottom - sys.top + PLAYHEAD_OVERHANG * 2,
    );

    paintCountIn(ctx, f, W, H);
  }

  /**
   * Played notation fades back into the paper, so the eye sits ahead of the
   * playhead rather than on what has gone.
   *
   * The bed colour, not a visible strip: this is drawn *over* the notes and
   * under nothing, so anything darker paints the left of the staff out.
   */
  private historyFade(f: LaneFrame, trackX: number, hitX: number, H: number): void {
    const ctx = this.ctx;
    const g = ctx.createLinearGradient(trackX, 0, hitX, 0);
    g.addColorStop(0, f.palette.lane);
    // *Not* `transparent`, which is transparent **black**: a gradient to it
    // interpolates the colour toward black as the alpha falls, so a light bed
    // fades through a grey slab on its way to nothing. Fade the bed's own
    // colour to zero alpha instead and only the notes underneath change.
    g.addColorStop(1, fadeOut(f.palette.lane));
    ctx.fillStyle = g;
    ctx.fillRect(trackX, 0, hitX - trackX, H);
  }

  /**
   * Lay out the staves for this frame.
   *
   * Which staves there are is the lesson's own answer (`staffPlan`): two for
   * music played with both hands, one — in whichever clef suits it — for a
   * single line. The whole system is centred in the field, so a second staff
   * lifts the first rather than pushing the music off the bottom.
   *
   * **Centred, unless the score would leave the field.** A part that sits four
   * ledger lines above its staff, with the degree row and the chord ribbon
   * under it, had its top notes cut off by the canvas at the window's floor.
   * Then the system moves the least that keeps the score's highest ink, its
   * lowest and the degree row inside, and where the field cannot hold all
   * three it centres what there is. Off the whole score (`reach`), never what
   * is on screen: the staff has to hold still while the music scrolls.
   */
  private system(f: LaneFrame, fieldH: number, reach: Reach | null): System {
    const clefs = f.staves.clefs;
    const last = clefs.length - 1;
    const height = STAFF_H * clefs.length + GRAND_GAP * last;

    const above = reach?.above ?? 0;
    const under = reach?.below ?? 0;
    // The row stands clear of whatever is written under the staff.
    const drop = degreeRowDrop(under, DEGREE_DROP, DEGREE_CLEAR, DEGREE_SIZE);
    const below = f.labelMode === "degree" ? Math.max(under, drop + DEGREE_SIZE / 2) : under;

    const centred = (fieldH - height) / 2;
    const least = above + SYSTEM_MARGIN;
    const most = fieldH - height - below - SYSTEM_MARGIN;
    const top = Math.round(
      least > most
        ? (fieldH - (above + height + below)) / 2 + above
        : Math.min(most, Math.max(least, centred)),
    );
    return systemAt(clefs, top, drop);
  }

  private staffLines(
    ctx: CanvasRenderingContext2D,
    x: number,
    w: number,
    topLineY: number,
    ink: string,
  ): void {
    ctx.fillStyle = ink;
    for (let i = 0; i < 5; i++) {
      ctx.fillRect(x, topLineY + i * SPACE - LINE_W / 2, w, LINE_W);
    }
  }

  /**
   * A hairline on every beat, and a barline before each bar's first.
   *
   * The two are different things. A hairline is **time**: it stands exactly
   * on its beat, the first of the bar like any other, and the note struck
   * there is drawn on it. A barline is **notation**: it stands before the
   * bar's first note (`leadOf`), so the note it introduces is clear of it.
   */
  private grid(
    f: LaneFrame,
    trackX: number,
    W: number,
    sys: System,
    xOfBeat: (b: number) => number,
    beatPx: number,
  ): void {
    const ctx = this.ctx;
    // From the window this frame is drawing, the way the roll does it. Deriving
    // it from `xOfBeat(0)` counted `absBeat` twice, so the range crept forward
    // at double speed and slid out from under the track — which is why a
    // barline would go missing and then reappear a few seconds later.
    const { first, last } = gridBeatRange(f.absBeat, this.window.behind, this.window.ahead);
    const edges = f.score ? this.barEdges(f.score, f.beatsPerBar, beatPx) : null;
    const runEnd = edges ? edges.bars * f.beatsPerBar * f.passes : Infinity;
    // A barline runs the whole system, joining the two staves — which is what
    // says they are one instrument and not two parts.
    const rule = (x: number, w: number) =>
      ctx.fillRect(x - w / 2, sys.top, w, sys.bottom - sys.top + LINE_W / 2);

    for (let b = first; b <= last; b++) {
      const x = xOfBeat(b);
      if (x >= trackX - 2 && x <= W + 2) {
        ctx.fillStyle = f.palette.grid;
        ctx.fillRect(
          Math.round(x),
          sys.top - GRID_OVERHANG,
          1,
          sys.bottom - sys.top + GRID_OVERHANG * 2,
        );
      }
      if (((b % f.beatsPerBar) + f.beatsPerBar) % f.beatsPerBar !== 0) continue;
      // Nothing is ruled after the final barline: there are no bars there.
      if (b > runEnd) continue;
      const barX = Math.round(x - this.leadOf(edges, b, f));
      if (barX < trackX - 2 || barX > W + 2) continue;
      ctx.fillStyle = f.palette.txt3;
      rule(barX, BARLINE_W);
      // Where the run ends, the thick line that says so.
      if (b === runEnd) rule(barX + BARLINE_W / 2 + FINAL_BAR_GAP + FINAL_BAR_W / 2, FINAL_BAR_W);
    }
  }

  /**
   * How far before beat `b`, a bar's first, its barline stands.
   *
   * Decided by what the score writes either side of it (`barEdges`), and only
   * by that — never by what is on screen — so a barline keeps its place from
   * the moment it scrolls in to the moment it leaves. Outside the run there is
   * no music to stand clear of, and the line takes the place it would have
   * before a plain note, so the count-in's bars are ruled like the run's.
   */
  private leadOf(
    edges: BarEdges | null,
    b: number,
    f: Pick<LaneFrame, "passes" | "beatsPerBar">,
    open = false,
  ): number {
    const plain = (SPACE / NOTEHEAD_EM_HEIGHT) * NOTEHEAD_EM_HALF_WIDTH;
    let ink = plain;
    let accidental = 0;
    let room = Infinity;
    if (edges) {
      const loop = edges.bars * f.beatsPerBar;
      const pass = Math.floor(b / loop);
      const bar = (b - pass * loop) / f.beatsPerBar;
      const inRun = (p: number) => p >= 0 && p < f.passes;
      if (inRun(pass)) {
        ink = Math.max(plain, edges.ink[bar]);
        accidental = edges.accidental[bar];
      }
      // What comes before a pass's first bar is the end of the pass before it.
      // At the start of a page's line nothing does: the bar before is on the
      // line above, and no barline is drawn there to stand clear of it.
      if (!open && (bar > 0 ? inRun(pass) : inRun(pass - 1))) {
        room = edges.room[bar > 0 ? bar : edges.bars];
      }
    }
    const ideal =
      Math.max(ink + BARLINE_HEAD_CLEAR, accidental > 0 ? accidental + BARLINE_ACCIDENTAL_CLEAR : 0) +
      BARLINE_W / 2;
    return barlineLead(ideal, Math.max(ink, accidental), room);
  }

  /**
   * Where the score's ink stands either side of each of its barlines, in
   * pixels from the first beat of the bar the line opens.
   *
   * Worked out once for a score at a zoom. Per bar: how far left of its first
   * beat the heads there reach (`ink`) and their accidentals (`accidental`),
   * and how near that beat the ink before it comes (`room` — a head, a dot, a
   * rest; `room[bars]` is the end of the pattern, which is what stands before
   * bar 0 of the next pass). A flag and a tie are left out: a tie is meant to
   * cross the line, and a flag is high on its stem where a line can pass it.
   */
  private barEdges(score: Score, beatsPerBar: number, beatPx: number): BarEdges {
    if (this.edges?.score !== score || this.edges.byPx.size > 64) {
      this.edges = { score, byPx: new Map() };
    }
    const cached = this.edges.byPx.get(beatPx);
    if (cached) return cached;
    const size = SPACE / NOTEHEAD_EM_HEIGHT;
    const bars = Math.max(1, Math.round(score.loopBeats / beatsPerBar));
    const ink = new Array<number>(bars).fill(-Infinity);
    const accidental = new Array<number>(bars).fill(0);
    const room = new Array<number>(bars + 1).fill(Infinity);
    const EPS = 1e-6;
    const visit = (beat: number, left: number, acc: number, right: number) => {
      const bar = Math.min(bars - 1, Math.floor(beat / beatsPerBar + EPS));
      if (beat - bar * beatsPerBar < EPS) {
        ink[bar] = Math.max(ink[bar], left);
        accidental[bar] = Math.max(accidental[bar], acc);
      }
      room[bar + 1] = Math.min(room[bar + 1], ((bar + 1) * beatsPerBar - beat) * beatPx - right);
    };
    for (const chord of score.chords) {
      const ink = this.chordInk(chord, size);
      visit(chord.beat, ink.left, ink.accidental, ink.right);
    }
    for (const r of score.rests) {
      // A bar's own rest sits in the middle of its bar, clear of both lines.
      if (r.wholeBar) continue;
      const half = this.restHalf(r.figure, size);
      visit(r.beat, half, 0, half);
    }
    const edges = { score, beatPx, bars, ink, accidental, room };
    this.edges.byPx.set(beatPx, edges);
    return edges;
  }

  /**
   * How far a chord's ink reaches either side of its beat: its heads to the
   * left (`left`) and its accidentals (`accidental`, 0 with none), and its
   * heads or its dots to the right (`right`). One measure for where a
   * barline stands (`barEdges`) and for a page set as printed (`pageColumns`).
   */
  private chordInk(chord: ScoreChord, size: number): { left: number; accidental: number; right: number } {
    const half = this.halfWidth(chord, size);
    const aside = chord.shifted ? 2 * half : 0;
    const second = chord.heads.some((h) => h.flipped) ? 2 * half : 0;
    const bearing = ACCIDENTAL_EM_BEARING * size * ACCIDENTAL_SCALE;
    let accidental = 0;
    for (const h of chord.heads) {
      if (!h.accidental) continue;
      accidental = Math.max(accidental, this.accidentalReach(chord, half, h.accidentalColumn) - bearing);
    }
    return {
      left: half - aside + (chord.up ? 0 : second),
      accidental,
      right: chord.dotted ? this.dotReach(chord, half) + DOT_R : aside + half + (chord.up ? second : 0),
    };
  }

  /**
   * How far right of its beat a lone note's flag reaches, 0 for a note with
   * none. A barline passes a flag high on its stem, so `barEdges` leaves it
   * out; the next note on a printed line cannot.
   */
  private flagReach(chord: ScoreChord, size: number): number {
    const flags = FIGURE_BEAMS[chord.figure];
    if (chord.beam >= 0 || flags <= 0 || chord.figure === "whole") return 0;
    const half = this.halfWidth(chord, size);
    const stem = (chord.shifted ? 2 * half : 0) + (chord.up ? half : -half);
    return stem + this.glyphInk(FLAG[flags], size).right;
  }

  /**
   * A music glyph's ink about its pen at a size, measured off the font once:
   * what the widths and heights here are read from instead of being guessed.
   */
  private glyphInk(glyph: string, size: number): GlyphInk {
    const key = `${size}:${glyph}`;
    let ink = this.inks.get(key);
    if (!ink) {
      const ctx = this.ctx;
      ctx.save();
      ctx.font = `${size}px ${MUSIC}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      const m = ctx.measureText(glyph);
      ctx.restore();
      ink = {
        left: m.actualBoundingBoxLeft,
        right: m.actualBoundingBoxRight,
        up: m.actualBoundingBoxAscent,
        down: m.actualBoundingBoxDescent,
      };
      this.inks.set(key, ink);
    }
    return ink;
  }

  /** Half the width of a rest's ink — it is centred on its beat (`REST_SEAT`). */
  private restHalf(figure: Figure, size: number): number {
    const ink = this.glyphInk(REST_GLYPH[figure], size);
    return (ink.left + ink.right) / 2;
  }

  /**
   * How far the score's ink goes outside its staves: above the top one's top
   * line and below the bottom one's bottom line.
   *
   * Everything the score writes there counts — heads, stems and the beams on
   * them, ties, accidentals, rests — because all of it can be what leaves the
   * field, or what the degree row runs into. A lower voice's stems point down
   * whatever its notes are, so a held middle C under a melody hangs three and
   * a half spaces under the staff; counting heads alone, the row sat across
   * those stems and the ties beside them.
   *
   * Worked out once for a score at a zoom (a tie bows by its length), with the
   * same functions that draw each thing, in each staff's own coordinates.
   */
  private reach(score: Score, beatPx: number): Reach {
    const c = this.reached;
    if (c && c.score === score && c.beatPx === beatPx) return c;
    let top = 0;
    let bottom = STAFF_H;
    this.inkOutside(score, beatPx, (_beat, from, to) => {
      top = Math.min(top, from);
      bottom = Math.max(bottom, to);
    });
    return (this.reached = { score, beatPx, above: -top, below: bottom - STAFF_H });
  }

  /**
   * The same measure bar by bar, for a page: each line of a page is as tall
   * as its own bars need, not as the lesson's tallest bar needs. Indexed by
   * the pattern's own bars. Not cached — a page asks once per line when it is
   * laid out, and never while it plays.
   */
  barReach(score: Score, beatsPerBar: number, beatPx: number): { above: number[]; below: number[] } {
    const bars = Math.max(1, Math.round(score.loopBeats / beatsPerBar));
    const top = new Array<number>(bars).fill(0);
    const bottom = new Array<number>(bars).fill(STAFF_H);
    this.inkOutside(score, beatPx, (beat, from, to) => {
      const bar = Math.min(bars - 1, Math.max(0, Math.floor(beat / beatsPerBar + 1e-6)));
      top[bar] = Math.min(top[bar], from);
      bottom[bar] = Math.max(bottom[bar], to);
    });
    return { above: top.map((t) => -t), below: bottom.map((b) => b - STAFF_H) };
  }

  /**
   * Everything the score writes, as how high it reaches on the top staff and
   * how low on the bottom one — in pixels from the top staff's top line and
   * from the bottom staff's own top line, so a staff's own height is
   * `STAFF_H`. Ink on any other staff reaches nothing (`Infinity` above,
   * `-Infinity` below). `mark` is told the beat it stands at, too.
   */
  private inkOutside(
    score: Score,
    beatPx: number,
    mark: (beat: number, from: number, to: number) => void,
  ): void {
    const size = SPACE / NOTEHEAD_EM_HEIGHT;
    const accSize = size * ACCIDENTAL_SCALE;
    const last = score.clefs.length - 1;
    // Pixels below a staff's own top line.
    const yOf = (step: number) => (8 - step) * HALF_SPACE;
    const put = (beat: number, staff: number, from: number, to: number) =>
      mark(beat, staff === 0 ? from : Infinity, staff === last ? to : -Infinity);

    const beamLines = score.beams.map((b) => yOf(beamTip(score, b)));
    for (const chord of score.chords) {
      const ys = chord.heads.map((h) => yOf(h.step));
      put(chord.beat, chord.staff, Math.min(...ys) - HALF_SPACE, Math.max(...ys) + HALF_SPACE);
      if (chord.figure !== "whole") {
        const tip = chord.beam >= 0 ? beamLines[chord.beam] : yOf(chordTip(chord));
        put(chord.beat, chord.staff, tip, tip);
      }
      const half = this.halfWidth(chord, size);
      chord.heads.forEach((h, i) => {
        if (h.dot !== null) put(chord.beat, chord.staff, yOf(h.dot) - DOT_R, yOf(h.dot) + DOT_R);
        if (h.accidental) {
          const ink = this.glyphInk(ACCIDENTAL[h.accidental], accSize);
          const baseline = ys[i] + ACCIDENTAL_EM_CENTRE[h.accidental] * accSize;
          put(chord.beat, chord.staff, baseline - ink.up, baseline + ink.down);
        }
        if (h.tieTo < 0) return;
        const next = score.chords[h.tieTo];
        const far = next.heads.find((x) => x.note === h.note);
        if (!far) return;
        const column = (next.beat - chord.beat) * beatPx;
        const span = this.tieSpan(
          chord,
          this.headX(chord, h, 0, size),
          half,
          this.headX(next, far, column, size) - this.halfWidth(next, size),
        );
        if (!span) return;
        const depth = TIE_RISE + TIE_CREST * (this.tieBow(span.w) + TIE_SWELL);
        put(chord.beat, chord.staff, ys[i] - (h.tieUp ? depth : 0), ys[i] + (h.tieUp ? 0 : depth));
      });
    }
    for (const r of score.rests) {
      const seat = REST_SEAT[r.figure];
      const ink = this.glyphInk(REST_GLYPH[r.figure], size);
      const baseline = yOf(seat.step + r.shift) + seat.em * size;
      put(r.beat, r.staff, baseline - ink.up, baseline + ink.down);
    }
  }

  /**
   * How much width the key signature needs, measured rather than assumed —
   * the advance of the glyph the font actually has, so the column fits it at
   * any staff size and for either accidental.
   */
  private signatureWidth(marks: readonly SignatureMark[]): number {
    if (marks.length === 0) return 0;
    const ctx = this.ctx;
    ctx.font = `${(SPACE / NOTEHEAD_EM_HEIGHT) * ACCIDENTAL_SCALE}px ${MUSIC}`;
    let w = 0;
    for (const m of marks) w += ctx.measureText(ACCIDENTAL[m.accidental]).width;
    return w + SIG_TAIL;
  }

  /** The clef's column: its own staff lines, the clef, the key, 4/4, a rule. */
  private clefGutter(f: LaneFrame, marks: readonly SignatureMark[], sys: System): void {
    const ctx = this.ctx;
    const p = f.palette;
    const gutter = this.gutter;

    // Opaque, so notation scrolling off the left disappears behind it.
    ctx.fillStyle = p.lane;
    ctx.fillRect(0, 0, gutter, this.el.clientHeight);
    for (const st of sys.staves) this.staffLines(ctx, 0, gutter, st.top, p.txt3);

    this.header(f, marks, sys, gutter - METRE_INSET);

    ctx.fillStyle = p.hair;
    ctx.fillRect(gutter - CLEF_RULE_W, 0, CLEF_RULE_W, this.el.clientHeight);
  }

  /**
   * What stands at the start of a staff: the brace and its rule on a grand
   * staff, the clefs, the key, and the metre centred on `metreX` — or no
   * metre, which is every line of a page after the first. The scrolling
   * sheet's gutter and the page's lines draw it alike.
   */
  private header(
    f: LaneFrame,
    marks: readonly SignatureMark[],
    sys: System,
    metreX: number | null,
  ): void {
    const ctx = this.ctx;
    const p = f.palette;
    const size = SPACE / NOTEHEAD_EM_HEIGHT;
    ctx.fillStyle = p.txt;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";

    if (sys.staves.length > 1) {
      // The brace, and the rule down the system's left edge. Both say the two
      // staves are one instrument; the brace is what says it is a keyboard.
      // The glyph fills its em box top to bottom, so at font size `span` on a
      // baseline of `sys.bottom` it lands on both staves' outer lines exactly;
      // the pen goes back by the left bearing so the ink starts at BRACE_X.
      const span = sys.bottom - sys.top;
      ctx.font = `${span}px ${MUSIC}`;
      ctx.fillText(BRACE, BRACE_X - span * BRACE_INK_EM.x0, sys.bottom);
      ctx.fillRect(BRACE_W + BRACE_RULE_GAP, sys.top, LINE_W, span);
    }

    const clefX = this.braceW + CLEF_X;
    // The treble clef curls around G4 and the bass clef's dots straddle F3 —
    // each seated on its own line, by its own measured reference.
    for (const st of sys.staves) this.clef(st.clef, clefX, st.bottom, size, p.txt);

    // The key signature, between clef and metre — where a reader looks for it,
    // and the reason a note in the key needs no accidental of its own. Every
    // staff carries it, a bass clef's written a third lower.
    const accSize = size * ACCIDENTAL_SCALE;
    ctx.font = `${accSize}px ${MUSIC}`;
    for (const st of sys.staves) {
      this.signature(
        st.clef === "bass" ? bassSignatureMarks(f.keyFifths) : marks,
        this.braceW + this.sigX0,
        st.bottom,
        accSize,
      );
    }

    // Time signature, stacked in the two halves of each staff.
    if (metreX === null) return;
    ctx.font = METRE_FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const metre = (top: number) => {
      ctx.fillText(String(f.beatsPerBar), metreX, top + SPACE);
      ctx.fillText("4", metreX, top + SPACE * 3);
    };
    for (const st of sys.staves) metre(st.top);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
  }

  /** A clef, seated on the line it names by its own measured reference. */
  private clef(which: Clef, x: number, bottomLineY: number, size: number, ink: string): void {
    const ctx = this.ctx;
    ctx.fillStyle = ink;
    ctx.font = `${size}px ${MUSIC}`;
    // A step is *half* a space — the same unit every other position here uses.
    ctx.fillText(
      which === "bass" ? CLEF_BASS : CLEF_TREBLE,
      x,
      bottomLineY - CLEF_LINE[which] * HALF_SPACE + CLEF_REF_EM[which] * size,
    );
  }

  /** A run of signature accidentals, in a staff's own coordinates. */
  private signature(
    marks: readonly SignatureMark[],
    x0: number,
    bottomLineY: number,
    accSize: number,
  ): void {
    const ctx = this.ctx;
    let x = x0;
    for (const m of marks) {
      const glyph = ACCIDENTAL[m.accidental];
      ctx.fillText(
        glyph,
        x,
        bottomLineY - m.step * HALF_SPACE + ACCIDENTAL_EM_CENTRE[m.accidental] * accSize,
      );
      x += ctx.measureText(glyph).width;
    }
  }

  // ------------------------------------------------------------ the music

  /**
   * Draw the score over the run: once for every pass of the pattern the window
   * can see.
   *
   * A pass is drawn whole or not at all — from the score's chords, never from
   * whatever instances happen to be on screen. That is what keeps a beam a
   * beam as its notes cross the edge of the window: culling used to decide
   * what was *grouped*, and a group that lost a member to the edge fell apart
   * into flagged notes for a frame or two.
   */
  private music(
    f: LaneFrame,
    score: Score,
    xOfBeat: (b: number) => number,
    sys: System,
    beatPx: number,
    line?: { start: number; end: number; barMiddle?: (barBeat: number) => number },
  ): void {
    const loop = score.loopBeats;
    if (loop <= 0) return;
    const ctx = this.ctx;
    const size = SPACE / NOTEHEAD_EM_HEIGHT;
    const byPass = this.instancesByPass(f.instances);
    const hues = this.hueIndex(f.hueOrder);

    // A bar's margin either side of what is on screen: a beam lives inside one
    // bar and a tie reaches no further than the next, so anything with a part
    // on screen is inside this and gets drawn whole. The canvas clips the rest.
    const from = f.absBeat - this.window.behind - f.beatsPerBar;
    const to = f.absBeat + this.window.ahead + f.beatsPerBar;
    // A page's line is not a window, though: it breaks at a barline, and the
    // bar before it stands on the line above. All it lends this one is its
    // ties; drawn and clipped like the rest, its last note left the edge of a
    // head beside the signature.
    const [lo, hi] = line ? [line.start - 1e-6, line.end - 1e-6] : [from, to];
    // Only the run's own passes. The count-in before it is not music yet, and
    // past the run's end there is nothing at all.
    const firstPass = Math.max(0, Math.floor(from / loop));
    const lastPass = Math.min(f.passes - 1, Math.floor(to / loop));

    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    for (let pass = firstPass; pass <= lastPass; pass++) {
      const origin = pass * loop;
      const insts = byPass.get(pass);
      const placed = new Map<number, Placed>();
      if (insts) {
        for (let i = 0; i < score.chords.length; i++) {
          const beat = origin + score.chords[i].beat;
          if (beat < from) continue;
          if (beat > to) break;
          const p = this.place(f, score.chords[i], xOfBeat(beat), sys, insts, hues, size);
          if (p) placed.set(i, p);
        }
      }
      // Lower staff first, so the upper one's ink lies over it where they meet.
      for (let staff = sys.staves.length - 1; staff >= 0; staff--) {
        const beams = new Set<number>();
        for (const p of placed.values()) {
          if (p.chord.staff !== staff) continue;
          const beat = origin + p.chord.beat;
          if (beat < lo || beat > hi) {
            p.chord.heads.forEach((_, i) => this.tieOn(score, p, i, origin, xOfBeat, size));
            continue;
          }
          this.chord(f, score, p, origin, xOfBeat, size, sys);
          if (p.chord.beam >= 0) beams.add(p.chord.beam);
        }
        for (const b of beams) this.beam(score, score.beams[b], placed, size, sys);
        this.rests(f, score, staff, origin, lo, hi, xOfBeat, size, sys, line?.barMiddle);
      }
      if (insts && f.labelMode === "degree") {
        this.degreeRow(f, score, insts, origin, from, to, xOfBeat, hues, sys, beatPx);
      }
    }
  }

  /** The frame's instances, by pass and then by place in the pattern. */
  private instancesByPass(list: readonly NoteInstance[]): Map<number, NoteInstance[]> {
    const c = this.byPass;
    if (c && c.list === list && c.length === list.length) return c.map;
    const map = new Map<number, NoteInstance[]>();
    for (const inst of list) {
      let row = map.get(inst.loopIndex);
      if (!row) map.set(inst.loopIndex, (row = []));
      row[inst.index] = inst;
    }
    this.byPass = { list, length: list.length, map };
    return map;
  }

  /** Each lane's place in the hue order — what picks a note's colour. */
  private hueIndex(order: readonly number[]): Map<number, number> {
    if (this.hues?.order === order) return this.hues.map;
    const map = new Map(order.map((lane, i) => [lane, i]));
    this.hues = { order, map };
    return map;
  }

  /** Half the width of a chord's heads. */
  private halfWidth(chord: ScoreChord, size: number): number {
    return size * headEm(chord.figure);
  }

  /**
   * Centre x of one head of a chord whose beat is at `column`.
   *
   * On the column, unless the score moved it: a whole chord one head to the
   * right where it stepped aside for the other voice, and a single head to the
   * far side of the stem where it is the other note of a second.
   */
  private headX(chord: ScoreChord, head: ScoreHead, column: number, size: number): number {
    const width = 2 * this.halfWidth(chord, size);
    return column + (chord.shifted ? width : 0) + (head.flipped ? (chord.up ? width : -width) : 0);
  }

  /**
   * A chord of the score, placed for one pass — or null when that pass has no
   * instance for it, which is the far end of the parked preview and nowhere
   * else: a running pass is spawned whole.
   */
  private place(
    f: LaneFrame,
    chord: ScoreChord,
    column: number,
    sys: System,
    insts: readonly NoteInstance[],
    hues: ReadonlyMap<number, number>,
    size: number,
  ): Placed | null {
    const heads: PlacedHead[] = [];
    for (const h of chord.heads) {
      const inst = insts[h.note];
      if (!inst) return null;
      heads.push({
        inst,
        x: this.headX(chord, h, column, size),
        y: sys.y(chord.staff, h.step),
        ink: noteInk(f, inst, hues.get(inst.lane) ?? 0),
      });
    }
    const half = this.halfWidth(chord, size);
    return {
      chord,
      column,
      x: column + (chord.shifted ? 2 * half : 0),
      half,
      heads,
      // The stem leaves the chord at the head it starts from, and wears its ink.
      ink: heads[chord.up ? 0 : heads.length - 1].ink,
    };
  }

  /** One chord: its heads, and everything that hangs off them but a beam. */
  private chord(
    f: LaneFrame,
    score: Score,
    p: Placed,
    origin: number,
    xOfBeat: (b: number) => number,
    size: number,
    sys: System,
  ): void {
    const ctx = this.ctx;
    const c = p.chord;
    const heads = c.heads;

    for (let i = 0; i < heads.length; i++) {
      const g = p.heads[i];
      // The highlight is for the strike. The rest of a tied note is held, not
      // played, and the playhead passing it is not a moment to mark.
      if (c.struck) this.highlight(f, g);
      this.ledgers(heads[i].step, g, c.staff, sys, LEDGER_LEN + 2 * (p.half - size * NOTEHEAD_EM_HALF_WIDTH));
      this.accidental(heads[i], g, p, size);
    }

    if (c.figure === "whole") {
      // The one figure taken from the font — see `WHOLE_NOTE`.
      ctx.font = `${size}px ${MUSIC}`;
      for (const g of p.heads) {
        ctx.fillStyle = g.ink;
        ctx.fillText(WHOLE_NOTE, g.x - WHOLE_NOTE_EM.dx * size, g.y + NOTEHEAD_EM_CENTRE * size);
      }
    } else {
      for (const g of p.heads) this.head(g, size, c.figure === "half");
      // A beamed chord's stem ends on its beam, which only the whole group
      // can place — `beam` draws those.
      if (c.beam < 0) {
        const tip = sys.y(c.staff, chordTip(c));
        this.stem(p, tip, size);
        const flags = FIGURE_BEAMS[c.figure];
        if (flags > 0) this.flag(p, tip, size, flags);
      }
    }

    for (let i = 0; i < heads.length; i++) {
      const h = heads[i];
      const g = p.heads[i];
      if (h.dot !== null) this.dot(p, g.ink, sys.y(c.staff, h.dot));
      this.tieOn(score, p, i, origin, xOfBeat, size);
    }
  }

  /**
   * The tie from a chord's head `i` to the same note's head in the chord it
   * is held on to, if it is tied. That chord is placed from the score and not
   * from the frame: a tie that starts on screen is drawn whether or not its
   * far end is.
   */
  private tieOn(
    score: Score,
    p: Placed,
    i: number,
    origin: number,
    xOfBeat: (b: number) => number,
    size: number,
  ): void {
    const h = p.chord.heads[i];
    if (h.tieTo < 0) return;
    const next = score.chords[h.tieTo];
    const far = next.heads.find((x) => x.note === h.note);
    if (!far) return;
    const farX = this.headX(next, far, xOfBeat(origin + next.beat), size);
    this.tie(p, p.heads[i], farX - this.halfWidth(next, size), h.tieUp);
  }

  /**
   * A bare notehead. Hollow for a half note, filled below that — the
   * distinction notation carries the value in.
   *
   * An ellipse rather than a glyph, which §1.4.2 allows for exactly this case:
   * the font's stemmed glyphs bring their own stem, and it only ever points
   * up. The glyph's own head, measured: half a staff space tall and
   * `NOTEHEAD_EM_HALF_WIDTH` either side.
   */
  private head(g: PlacedHead, size: number, hollow: boolean): void {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.ellipse(g.x, g.y, size * NOTEHEAD_EM_HALF_WIDTH, HALF_SPACE, -0.32, 0, Math.PI * 2);
    if (hollow) {
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = g.ink;
      ctx.stroke();
    } else {
      ctx.fillStyle = g.ink;
      ctx.fill();
    }
  }

  /**
   * Where a stem stands: on the right edge of the heads when it points up and
   * on the left when it points down. The side it leaves the head on is part of
   * the convention, not a detail, and a down-stem on the right reads as a
   * mistake.
   *
   * **The one place that offset lives.** Two copies is what came apart before:
   * the beam kept its own, which tracked something else, and every beamed stem
   * stood 2.3px clear of the head it belonged to.
   */
  private stemX(p: Placed, size: number): number {
    return p.x + (p.chord.up ? 1 : -1) * size * NOTEHEAD_EM_HALF_WIDTH;
  }

  /** A chord's stem, from the head it starts at to `tip`. */
  private stem(p: Placed, tip: number, size: number): void {
    const ctx = this.ctx;
    // An up-stem rises out of the lowest head and a down-stem falls from the
    // highest; the others are passed on the way.
    const foot = p.chord.up
      ? Math.max(...p.heads.map((g) => g.y))
      : Math.min(...p.heads.map((g) => g.y));
    ctx.fillStyle = p.ink;
    ctx.fillRect(this.stemX(p, size) - STEM_W / 2, Math.min(tip, foot), STEM_W, Math.abs(foot - tip));
  }

  /** A flag, hung off the stem's tip — mirrored about it when the stem is down. */
  private flag(p: Placed, tip: number, size: number, flags: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = p.ink;
    ctx.font = `${size}px ${MUSIC}`;
    // The flag's ink starts at its own pen, so the pen goes on the stem's
    // outer edge — the side the flag curls away from.
    const x = this.stemX(p, size) - STEM_W / 2;
    if (p.chord.up) {
      ctx.fillText(FLAG[flags], x, tip + FLAG_EM_TIP * size);
    } else {
      // Flipping about the tip puts the flag's attachment on the stem's
      // bottom and curls it back up, which is the down-stem shape.
      ctx.translate(0, tip);
      ctx.scale(1, -1);
      ctx.fillText(FLAG[flags], x, FLAG_EM_TIP * size);
    }
    ctx.restore();
  }

  /**
   * A beamed run: one stem each, ending on a shared line, and the strokes the
   * score lists across them (§1.4.2 — the font has no beam, so it is
   * assembled).
   *
   * The whole group takes **one** direction and the beam sits on the far side
   * of the heads from them: above for stems up, below for stems down. Strokes
   * after the first stack back *toward* the heads, so the outermost is always
   * the one the stems reach.
   */
  private beam(
    score: Score,
    beam: ScoreBeam,
    placed: ReadonlyMap<number, Placed>,
    size: number,
    sys: System,
  ): void {
    const members: Placed[] = [];
    for (const i of beam.chords) {
      const p = placed.get(i);
      // Part of it lies outside what this pass is drawing, so all of it is off
      // screen: the margin in `music` is a whole bar, and a beam fits in one.
      if (!p) return;
      members.push(p);
    }
    const ctx = this.ctx;
    const up = beam.up;
    // Every stem ends on the same line, a full stem past the group's nearest
    // head — and the whole stack stays clear of that head, not just the first
    // stroke.
    const line = sys.y(members[0].chord.staff, beamTip(score, beam));
    for (const p of members) this.stem(p, line, size);

    /** The top of the stroke at `level`, counting inwards from the stems' tips. */
    const top = (level: number) => (up ? line + level * BEAM_GAP : line - level * BEAM_GAP - BEAM_H);
    ctx.fillStyle = members[0].ink;
    for (const s of beam.strokes) {
      const x0 = this.stemX(members[s.from], size);
      if (s.stub === 0) {
        const x1 = this.stemX(members[s.to], size);
        ctx.fillRect(x0 - STEM_W / 2, top(s.level), x1 - x0 + STEM_W, BEAM_H);
      } else {
        // A note with more beams than its neighbours: a half-length stub on
        // its own stem, pointing the way the score says (§1.4.2).
        ctx.fillRect(s.stub > 0 ? x0 : x0 - BEAM_STUB, top(s.level), BEAM_STUB, BEAM_H);
      }
    }
  }

  /**
   * One staff's rests for one pass of the pattern.
   *
   * Placed from the pattern beat like the barlines rather than from a note
   * instance, because a rest is not a note: nothing spawns it, nothing scores
   * it, and it has no rating to wear. It takes `palette.txt` for the same
   * reason — a silence is notation, never a result, so it stays outside the
   * two colour languages entirely. The other hand's silences, in a one-hand
   * step, are that hand's and take its ink: a staff of faint notes with
   * black rests among them read as two parts.
   */
  private rests(
    f: LaneFrame,
    score: Score,
    staff: number,
    origin: number,
    from: number,
    to: number,
    xOfBeat: (b: number) => number,
    size: number,
    sys: System,
    barMiddle?: (barBeat: number) => number,
  ): void {
    const ctx = this.ctx;
    ctx.font = `${size}px ${MUSIC}`;
    for (const r of score.rests) {
      if (r.staff !== staff) continue;
      const beat = origin + r.beat;
      if (beat < from || beat > to) continue;
      const seat = REST_SEAT[r.figure];
      ctx.fillStyle = r.accompaniment ? f.palette.otherHand : f.palette.txt;
      // A bar's rest sits in the middle of its bar, not on its first beat: it
      // says the whole bar is silent, and nothing happens on the downbeat.
      // Spaced by time the middle beat is the middle; printed, it is not.
      const x = r.wholeBar
        ? (barMiddle?.(beat) ?? xOfBeat(beat + f.beatsPerBar / 2))
        : xOfBeat(beat);
      ctx.fillText(
        REST_GLYPH[r.figure],
        x - seat.dx * size,
        sys.y(staff, seat.step + r.shift) + seat.em * size,
      );
    }
  }

  /**
   * The degree row under the staff (handoff 11 §1.2).
   *
   * A notehead is 17px of solid ink and carries no text, so unlike the roll
   * there is nowhere to put the label *inside* it. It goes on its own line
   * below the staff and above the keyboard, which is also where Hooktheory
   * puts its numerals.
   *
   * **What the row says is the score's** (`Score.degrees`): one group per
   * struck beat, each degree once, as the staff above spells it. Here it is
   * only set — centred on the beat's column, a chord's digits side by side
   * (the frames do not draw that case, and stacking them was not an option in
   * a one-line row), each in the hue of the note it is named for.
   *
   * The row's place is the system's (`System.degreeRow`): pushed clear of the
   * lesson's lowest note, and holding still while the music scrolls. Its type
   * and spacing are the lesson's too (`degreeSetting`).
   */
  private degreeRow(
    f: LaneFrame,
    score: Score,
    insts: readonly NoteInstance[],
    origin: number,
    from: number,
    to: number,
    xOfBeat: (b: number) => number,
    hues: ReadonlyMap<number, number>,
    sys: System,
    beatPx: number,
  ): void {
    const ctx = this.ctx;
    const { size, gap } = this.degreeSetting(score, beatPx);
    ctx.save();
    ctx.font = `700 ${size}px ${MONO}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const group of score.degrees) {
      const beat = origin + group.beat;
      if (beat < from) continue;
      if (beat > to) break;
      // Past the far end of the parked preview nothing is drawn — `place`.
      if (group.parts.some((q) => !insts[q.note])) continue;
      const widths = group.parts.map((q) => ctx.measureText(q.label).width);
      const total = widths.reduce((a, b) => a + b, 0) + gap * (group.parts.length - 1);
      let x = xOfBeat(beat) - total / 2;
      group.parts.forEach((q, i) => {
        const inst = insts[q.note];
        // The note's own hue, walked toward the paper's opposite until it is
        // readable — a dimmed instrument tint on staff paper fails outright.
        // A degree only the other hand strikes is that hand's, and as faint.
        ctx.fillStyle = inst.accompaniment
          ? f.palette.otherHand
          : readableInk(
              hueOf(f.palette, f.instrument, hues.get(inst.lane) ?? 0).full,
              f.theme,
              f.palette.lane,
            );
        ctx.fillText(q.label, x, sys.degreeRow);
        x += widths[i] + gap;
      });
    }
    ctx.restore();
  }

  /**
   * The row's type size and the gap between a chord's digits, for a score at
   * a zoom: the design's, unless this lesson's chords stand too close for it
   * (`degreeRowFit`). Worked out once — the row is one setting throughout.
   */
  private degreeSetting(score: Score, beatPx: number): DegreeSetting {
    const ctx = this.ctx;
    // One character's width, asked for each time: the face is a webfont, and a
    // figure measured off its fallback must not outlive the fallback.
    ctx.font = `700 ${DEGREE_SIZE}px ${MONO}`;
    const advance = ctx.measureText("0").width / DEGREE_SIZE;
    const c = this.degrees;
    if (c && c.score === score && c.beatPx === beatPx && c.advance === advance) return c.setting;
    const setting = degreeRowFit(
      score.degrees.map((g) => ({
        beat: g.beat,
        count: g.parts.length,
        chars: g.parts.reduce((n, q) => n + q.label.length, 0),
      })),
      score.loopBeats,
      beatPx,
      advance,
      { size: DEGREE_SIZE, gap: DEGREE_GAP },
      DEGREE_LEAST,
    );
    this.degrees = { score, beatPx, advance, setting };
    return setting;
  }

  /**
   * The note under the playhead, before it has been judged — a note to
   * strike, so never one of the other hand's, which the app plays.
   */
  private highlight(f: LaneFrame, g: PlacedHead): void {
    if (g.inst.resolved || g.inst.accompaniment) return;
    if (Math.abs(g.inst.time - f.now) > f.secPerBeat * HIGHLIGHT_NEAR) return;
    this.ring(g);
  }

  /** The highlight itself: a soft disc of the note's own ink behind its head. */
  private ring(g: PlacedHead): void {
    const ctx = this.ctx;
    ctx.globalAlpha = HIGHLIGHT_ALPHA;
    ctx.fillStyle = g.ink;
    ctx.beginPath();
    ctx.arc(g.x, g.y, HIGHLIGHT_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  /** The ledger lines a head needs, each centred on the head itself. */
  private ledgers(step: number, g: PlacedHead, staff: number, sys: System, len: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = g.ink;
    for (const s of ledgerSteps(step)) {
      ctx.fillRect(g.x - len / 2, sys.y(staff, s) - LEDGER_W / 2, len, LEDGER_W);
    }
  }

  /**
   * A head's accidental, left of the column in the place the score gave it.
   *
   * Left of the **column**, not of the head: a voice that stepped aside still
   * writes its accidental before everything struck at that beat. A down-stem
   * chord with a second in it has a head left of its stem, and the accidentals
   * clear that one too.
   */
  private accidental(h: ScoreHead, g: PlacedHead, p: Placed, size: number): void {
    if (!h.accidental) return;
    const ctx = this.ctx;
    const accSize = size * ACCIDENTAL_SCALE;
    ctx.fillStyle = g.ink;
    ctx.font = `${accSize}px ${MUSIC}`;
    ctx.fillText(
      ACCIDENTAL[h.accidental],
      p.column - this.accidentalReach(p.chord, p.half, h.accidentalColumn),
      g.y + ACCIDENTAL_EM_CENTRE[h.accidental] * accSize,
    );
  }

  /**
   * How far left of its beat's column the accidental in column `column` of a
   * chord puts its pen. One function for where it is drawn and for what has
   * to stand clear of it (`barEdges`).
   */
  private accidentalReach(chord: ScoreChord, half: number, column: number): number {
    const leftmost = !chord.up && chord.heads.some((x) => x.flipped) ? 2 * half : 0;
    return leftmost + ACCIDENTAL_X + column * ACCIDENTAL_COLUMN;
  }

  /**
   * Where a chord's augmentation dots stand, right of its beat's column: clear
   * of its rightmost head, which for an up-stem chord with a second in it is
   * the flipped one — and of the lower voice's heads, where those stepped
   * aside into the dots' place (`ScoreChord.dotsPast`).
   */
  private dotReach(chord: ScoreChord, half: number): number {
    const rightmost = chord.up && chord.heads.some((x) => x.flipped) ? 2 * half : 0;
    const own = (chord.shifted ? 2 * half : 0) + half + rightmost;
    // Those heads stand one of their own widths right of the beat.
    const beside = chord.dotsPast ? (3 * half * headEm(chord.dotsPast)) / headEm(chord.figure) : 0;
    return Math.max(own, beside) + DOT_CLEAR + DOT_R;
  }

  /** The same, on the canvas. */
  private dotX(p: Placed): number {
    return p.column + this.dotReach(p.chord, p.half);
  }

  /**
   * An augmentation dot, in the space the score put it in. `U+1D16D` is a
   * combining mark with no advance width and cannot be positioned, so it is
   * drawn (§1.4.1).
   */
  private dot(p: Placed, ink: string, y: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.arc(this.dotX(p), y, DOT_R, 0, Math.PI * 2);
    ctx.fill();
  }

  /** A tie from a head to `toX`, the near edge of the head it is held on to. */
  private tie(p: Placed, g: PlacedHead, toX: number, up: boolean): void {
    const span = this.tieSpan(p.chord, g.x - p.column, p.half, toX - p.column);
    if (!span) return;
    const x0 = p.column + span.x0;
    const w = span.w;
    const x1 = x0 + w;
    const ctx = this.ctx;
    const d = up ? -1 : 1;
    const y = g.y + d * TIE_RISE;
    const bow = this.tieBow(w);
    ctx.fillStyle = g.ink;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.bezierCurveTo(x0 + w * 0.3, y + d * (bow + TIE_SWELL), x1 - w * 0.3, y + d * (bow + TIE_SWELL), x1, y);
    ctx.bezierCurveTo(x1 - w * 0.3, y + d * bow, x0 + w * 0.3, y + d * bow, x0, y);
    ctx.fill();
  }

  /**
   * Where a tie starts and how long it is, from its chord's column: from just
   * past the head — past the chord's dots when it has them, so the curve
   * starts in the open — to just short of `to`, the near edge of the head it
   * is held on to. How it fits where there is little air between the two is
   * the engine's rule (`tieSpan`); null only where there is none.
   */
  private tieSpan(
    chord: ScoreChord,
    headX: number,
    half: number,
    to: number,
  ): { x0: number; w: number } | null {
    return tieSpan(chord.dotted ? this.dotReach(chord, half) + DOT_R : headX + half, to, TIE_GAP);
  }

  /** How far a tie of this length bows: longer ties bow further, up to a point. */
  private tieBow(w: number): number {
    return Math.min(TIE_BOW_MAX, TIE_BOW_MIN + w * TIE_BOW_RATE);
  }
}

/** Half the width of a figure's head, in em: the whole note's is wider than the rest. */
function headEm(figure: Figure): number {
  return figure === "whole" ? WHOLE_NOTE_EM.halfWidth : NOTEHEAD_EM_HALF_WIDTH;
}

/** The height of a system of these staves, from the top line to the bottom one. */
const systemHeight = (clefs: readonly Clef[]): number =>
  STAFF_H * clefs.length + GRAND_GAP * (clefs.length - 1);

/** The staves stood with the top one's top line at `top`, and the degree row `drop` under them. */
function systemAt(clefs: readonly Clef[], top: number, drop: number): System {
  const height = systemHeight(clefs);
  const staves = clefs.map((clef, i) => {
    const staffTop = top + i * (STAFF_H + GRAND_GAP);
    return { clef, top: staffTop, bottom: staffTop + STAFF_H };
  });
  const y = (staff: number, step: number) => staves[staff].bottom - step * HALF_SPACE;
  return {
    staves,
    top,
    bottom: top + height,
    degreeRow: top + height + drop,
    y,
    yOfPitch: (staff, pitch, keyFifths) =>
      y(staff, spell(pitch, keyFifths).step + CLEF_STEP_OFFSET[staves[staff].clef]),
  };
}

/**
 * The same colour at zero alpha, for the far end of a fade.
 *
 * Canvas gradients interpolate premultiplied-ish in sRGB, so a stop of
 * `transparent` drags the colour toward black on the way out. Anything but the
 * colour's own transparent form leaves a visible cast.
 */
function fadeOut(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "rgba(0,0,0,0)";
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},0)`;
}
