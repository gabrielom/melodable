/**
 * What the steps column and the learn view say about a song's steps (turn 14
 * of the design canvas, 14a and 14h): one card per step, in the order they
 * are learned, and the captions over the step written out.
 *
 * A card is a step a run can be started on — a part with one hand or both —
 * so a song file's exercises are a card each ("G left hand"), a piano part
 * combined by hand is three ("Part B · right hand", "· left hand", "· both
 * hands"), and a pads part is one, named after its lesson, since "Part B"
 * says nothing about a groove. Pure, so it is tested without a DOM.
 */

import { pointsToGo, type SongState, type StepState } from "@/engine/course";
import { HAND_NAME, HAND_TITLE, describeStep, type StepHand } from "@/engine/hands";
import { lessonKey } from "@/engine/lesson-edit";
import { lessonRepeats } from "@/engine/scoring";
import type { Lesson } from "@/engine/types";

export interface StepCard {
  lessonId: string;
  hand: StepHand;
  /** "G left hand", "Part B · left hand", "Backbeat". */
  title: string;
  /** What to listen for or what the hand plays. */
  hint: string;
  /** "LEFT HAND · 80 BPM · 1 BAR × 13". */
  facts: string;
  state: StepState;
  /** The best qualifying run, 0..1, or null before there is one. */
  best: number | null;
  status: { text: string; tone: "quiet" | "mark" };
  /** The step the song suggests next: the amber ring. */
  suggested: boolean;
  /** The first card of a part after the first, when parts have hands: the column leaves a gap before it. */
  gap: boolean;
}

/** A tempo as the bar would say it, without a trailing ".0". */
function tempo(bpm: number): string {
  const r = Math.round(bpm * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** "1 BAR × 13", "8 BARS × 2", "16 BARS". */
export function lengthFacts(bars: number, repeats: number): string {
  const b = bars === 1 ? "1 BAR" : `${bars} BARS`;
  return repeats > 1 ? `${b} × ${repeats}` : b;
}

/** A card's status line: the stepper's and the picker's three states. */
export function statusOf(state: StepState, best: number | null): StepCard["status"] {
  if (state === "passed") return { text: "PASSED", tone: "quiet" };
  if (best !== null) return { text: `${pointsToGo(best)} TO GO`, tone: "mark" };
  return { text: "NOT PLAYED", tone: "quiet" };
}

/**
 * Every step of a song as a card, in the order the song is learned.
 * `lessonOf` finds a part's lesson; a part whose lesson has gone is left out.
 */
export function stepCards(song: SongState, lessonOf: (id: string) => Lesson | undefined): StepCard[] {
  const handed = song.steps.some((s) => s.hands.length > 1);
  const last = song.steps.length - 1;
  const out: StepCard[] = [];
  song.steps.forEach((step, part) => {
    const lesson = lessonOf(step.lessonId);
    if (!lesson) return;
    const pads = lesson.instrument === "pads";
    const length = lengthFacts(lesson.bars, lessonRepeats(lesson));
    const bpm = `${tempo(lesson.bpm)} BPM`;
    step.hands.forEach((hs, k) => {
      const several = step.hands.length > 1;
      // Named by the song file, a step is its name. Combined by hand, a part
      // with hands is named for the hand, and one played one way only is
      // named for its lesson — "Part B" says nothing about what is in it.
      const title = song.named
        ? step.title
        : several
          ? `${step.title} · ${HAND_TITLE[hs.hand].toLowerCase()}`
          : lesson.name;
      const play = pads ? "PADS" : HAND_NAME[hs.hand];
      const facts =
        song.named || several ? `${play} · ${bpm} · ${length}` : `${step.label} · ${play} · ${bpm} · ${length}`;
      // A song file writes what to listen for, and so does a pads lesson. A
      // clip combined by hand only says "Imported clip", so its card says
      // what the hand plays instead — the picker's own description.
      const hint =
        song.named || pads
          ? (lesson.hint ?? "")
          : describeStep(lesson.notes, hs.hand, part === last ? "the song" : step.title, lessonKey(lesson));
      out.push({
        lessonId: step.lessonId,
        hand: hs.hand,
        title,
        hint,
        facts,
        state: hs.state,
        best: hs.best,
        status: statusOf(hs.state, hs.best),
        suggested: part === song.suggested && hs.hand === song.suggestedHand,
        gap: handed && k === 0 && part > 0,
      });
    });
  });
  return out;
}

/** The card for a lesson and hand, or the lesson's first card, or -1. */
export function cardIndex(cards: readonly StepCard[], lessonId: string, hand: StepHand): number {
  const exact = cards.findIndex((c) => c.lessonId === lessonId && c.hand === hand);
  return exact >= 0 ? exact : cards.findIndex((c) => c.lessonId === lessonId);
}

// ---------------------------------------------------------------- captions

const WORDS = [
  "NO", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN",
  "ELEVEN", "TWELVE", "THIRTEEN", "FOURTEEN", "FIFTEEN", "SIXTEEN", "SEVENTEEN",
  "EIGHTEEN", "NINETEEN", "TWENTY",
];

/** A count as a caption says it: in words to twenty, in figures past it. */
export function countWords(n: number): string {
  return WORDS[n] ?? String(n);
}

/** "ONE BAR", "EIGHT BARS", "255 BARS". */
export function barsWords(bars: number): string {
  return `${countWords(bars)} ${bars === 1 ? "BAR" : "BARS"}`;
}

/** ", PLAYED 13 TIMES", ", PLAYED TWICE", or nothing for a step played once. */
export function playedWords(repeats: number): string {
  if (repeats <= 1) return "";
  return repeats === 2 ? ", PLAYED TWICE" : `, PLAYED ${repeats} TIMES`;
}

const OTHER: Record<"R" | "L", string> = { R: "LEFT", L: "RIGHT" };

/**
 * The caption on the right of the learn view: what the colours mean while
 * the step is only being read, what is sounding while LISTEN plays, and that
 * nothing is kept while NOTE BY NOTE waits.
 */
export function learnAside(o: {
  hand: StepHand;
  /** Whether the music has notes in both hands at all. */
  twoHands: boolean;
  listening: boolean;
  noteByNote: boolean;
  bpm: number;
}): string {
  // A step for one hand greys the other only where the other has notes.
  const greyed = o.hand !== "BOTH" && o.twoHands;
  if (o.noteByNote) return "NOTE BY NOTE · NO CLOCK, NOTHING GRADED";
  if (o.listening) {
    return `LISTENING AT ${tempo(o.bpm)} BPM${greyed ? " · BOTH HANDS SOUND, YOURS IN COLOUR" : ""}`;
  }
  if (o.hand !== "BOTH") return greyed ? `GREY: THE ${OTHER[o.hand]} HAND, PLAYED FOR YOU` : "";
  return o.twoHands ? "BOTH HANDS" : "";
}
