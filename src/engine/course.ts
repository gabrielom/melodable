/**
 * A song learned in steps.
 *
 * Several lessons combined into one: the parts of a song in order, the whole
 * song last. **Every step is open from the start** — the player moves between
 * them freely — and 80% at the lesson's own tempo marks one complete. The
 * order is only a suggestion: what is offered next is the first step not yet
 * complete.
 *
 * **The parts stay ordinary lessons.** The trainer, the scorer and the run
 * history never learn that a lesson belongs to a song. What a song adds is an
 * order, a pass mark, and a record of the best *qualifying* run at each step —
 * and all of that is here, pure, so it can be tested without a store.
 *
 * **A pass is stored, never re-derived from the run history.** History keeps
 * the last `MAX_ATTEMPTS` runs and drops the oldest, so a passing run would
 * eventually fall out of it and the step would quietly lock again. The best
 * qualifying score per step is kept on its own, and it only ever goes up.
 */

import type { StepHand } from "./hands";
import { shownTempo } from "./types";

/** Share of a run that has to land for a step to count as passed. */
export const PASS_MARK = 0.8;
/** The mark as the whole percent every screen names it by. */
export const PASS_PERCENT = Math.round(PASS_MARK * 100);

/**
 * Whether an accuracy reaches the mark **as the player sees it**. The summary
 * rounds to a whole percent, so a run of 79.6% reads "80" — and a screen that
 * says 80 beside a mark of 80 and then refuses the pass would be arguing with
 * itself. The comparison is made on the number that is shown.
 */
export function passes(accuracy: number): boolean {
  return Math.round(accuracy * 100) >= PASS_PERCENT;
}

/** Whole percentage points still to find, as the summary would count them. */
export function pointsToGo(accuracy: number): number {
  return Math.max(0, PASS_PERCENT - Math.round(accuracy * 100));
}

export interface Course {
  id: string;
  name: string;
  /**
   * The song's description, when one has been written in edit mode. Absent,
   * the card shows the full song's own — the song wears that card.
   */
  hint?: string;
  /** Lesson ids in the order they are learned. The last is the whole song. */
  lessonIds: string[];
  /**
   * What each step is called, as written, index for index with `lessonIds` —
   * when a song file named them ("Cm left hand"). Absent, a step is named by
   * its place (`stepLabel`), which is all a song combined by hand can say.
   */
  names?: string[];
  /**
   * A song that ships with the app (`data/songs`). It comes from the code on
   * every launch, like a built-in lesson, so it is never stored and cannot
   * be split; what the player renames is laid over it. A stored song is
   * never one (`usableCourses` does not read this).
   */
  builtin?: boolean;
}

/**
 * Best qualifying accuracy per step, 0..1, keyed by `stepKey`. Absent = never
 * qualified.
 *
 * A part's both-hands step is keyed by the lesson id alone, which is what
 * every key was before parts had hands (handoff 15) — so a part score saved
 * then reads as that part's both-hands best, and nobody loses progress.
 */
export type CourseProgress = Readonly<Record<string, number>>;

/** Where a step's best is kept: the lesson id, with the hand for one hand. */
export function stepKey(lessonId: string, hand: StepHand): string {
  return hand === "BOTH" ? lessonId : `${lessonId}#${hand}`;
}

/**
 * Whether `key` is one of `stepKey`'s for this lesson: its own id, or the id
 * with a hand. Exactly that, and not "begins with the id" — `import-1-2` is
 * a different lesson from `import-1-23`.
 */
export function isStepKeyOf(key: string, lessonId: string): boolean {
  return key === lessonId || key.startsWith(`${lessonId}#`);
}

/** Complete, or still to do. There is no locked state: any step can be played. */
export type StepState = "passed" | "todo";

/** One of a part's steps: a hand, or both, with its own best. */
export interface HandStep {
  hand: StepHand;
  key: string;
  state: StepState;
  best: number | null;
}

/**
 * A part of the song. `state` and `best` are the part's own, and a part is
 * complete when its **both-hands** step is passed — the one-hand steps are
 * practice on the way there, and passing both hands completes it even if
 * they were never played (handoff 15).
 */
export interface Step {
  lessonId: string;
  /** In the capitals a chip or a header uses: "PART C", "CM LEFT HAND". */
  label: string;
  /** As a sentence writes it: "Part C", "Cm left hand" (`stepTitle`). */
  title: string;
  state: StepState;
  /** Best qualifying both-hands run, or null if there has not been one. */
  best: number | null;
  /**
   * The part's steps in the order they are learned: R, L, BOTH — or one step
   * alone, BOTH or the hand an exercise is for (`Lesson.hand`).
   */
  hands: HandStep[];
}

/** Which steps each part has; a part told nothing has both hands only. */
export type HandsOf = (lessonId: string) => readonly StepHand[];

/**
 * What a step is called: parts by letter, the last one the full song.
 *
 * Positional on purpose. The lessons being combined were imported as separate
 * clips and their names say nothing reliable about which part they are — the
 * order they were picked in is the only statement the player made about it.
 */
export function stepLabel(index: number, count: number): string {
  if (index === count - 1) return "FULL SONG";
  return `PART ${String.fromCharCode(65 + index)}`;
}

/**
 * A step's label as it is written in a sentence: "PART B" → "Part B", "FULL
 * SONG" → "Full song". A part's letter is a name, so it keeps its capital.
 */
export function sentenceCase(label: string): string {
  return label
    .split(" ")
    .map((w, i) => (w.length === 1 ? w : i === 0 ? w[0] + w.slice(1).toLowerCase() : w.toLowerCase()))
    .join(" ");
}

/**
 * Every step with its state: complete once its best qualifying run reached the
 * mark, still to do until then.
 *
 * **Nothing is locked.** An earlier version opened the steps one at a time,
 * each behind the one before; the user asked to move between them freely,
 * with the mark saying only what is done. So the order decides one thing —
 * which step is *suggested* — and nothing about which may be played.
 */
export function stepsOf(course: Course, progress: CourseProgress, handsOf?: HandsOf): Step[] {
  const last = course.lessonIds.length - 1;
  const handStep = (lessonId: string, hand: StepHand): HandStep => {
    const key = stepKey(lessonId, hand);
    const best = progress[key] ?? null;
    return { hand, key, best, state: best !== null && passes(best) ? "passed" : "todo" };
  };
  return course.lessonIds.map((lessonId, i) => {
    const own: readonly StepHand[] = handsOf ? handsOf(lessonId) : ["BOTH"];
    // The full song is played with both hands and nothing else: it is the
    // song, and the parts are where the hands are learned. A part played one
    // way only — an exercise for one hand — is that one step, wherever it
    // stands, and passing it is what completes the part.
    const order = own.length === 1 ? own : i === last ? (["BOTH"] as const) : own;
    const hands = (order.length === 1 || order.includes("BOTH") ? order : [...order, "BOTH" as const]).map(
      (h) => handStep(lessonId, h),
    );
    const mine = hands[hands.length - 1];
    const name = course.names?.[i];
    const label = name ? name.toUpperCase() : stepLabel(i, course.lessonIds.length);
    return {
      lessonId,
      label,
      title: name ?? sentenceCase(label),
      state: mine.state,
      best: mine.best,
      hands,
    };
  });
}

/**
 * The part to offer: the first not yet complete, in the song's order. Null
 * once every part is — there is nothing left to suggest.
 */
export function suggestedStep(steps: readonly Step[]): number | null {
  const i = steps.findIndex((s) => s.state !== "passed");
  return i >= 0 ? i : null;
}

/**
 * Which of a part's steps to play when the part is chosen without one: the
 * first not yet passed, right hand then left then both — or, once the part is
 * complete, its last step, since that is the part itself: both hands, or the
 * one hand an exercise is for.
 */
export function handToPlay(step: Step): StepHand {
  const own = step.hands[step.hands.length - 1]?.hand ?? "BOTH";
  if (step.state === "passed") return own;
  return step.hands.find((h) => h.state !== "passed")?.hand ?? own;
}

/** Where a song stands, as the section picker and the run summary show it. */
export interface SongState {
  courseName: string;
  steps: Step[];
  /** Parts complete. Counting stays per part, whatever steps a part has. */
  passedCount: number;
  /** The first part not yet complete; null once they all are. */
  suggested: number | null;
  /** The step of that part to play next; null once every part is complete. */
  suggestedHand: StepHand | null;
  /** Every step of every part, the full song included. */
  stepCount: number;
  /** Every part is complete. */
  complete: boolean;
  /**
   * Some step is called something other than its place (`Course.names`): a
   * song file's "Cm left hand", where a song combined by hand only ever says
   * "PART A". A file that names its steps by their places reads as one that
   * does not.
   */
  named: boolean;
}

export function songState(course: Course, progress: CourseProgress, handsOf?: HandsOf): SongState {
  const steps = stepsOf(course, progress, handsOf);
  const passedCount = steps.filter((s) => s.state === "passed").length;
  const suggested = suggestedStep(steps);
  return {
    courseName: course.name,
    steps,
    passedCount,
    suggested,
    suggestedHand: suggested === null ? null : handToPlay(steps[suggested]),
    stepCount: steps.reduce((n, s) => n + s.hands.length, 0),
    complete: passedCount === steps.length,
    named: steps.some((s, i) => s.label !== stepLabel(i, steps.length)),
  };
}

/**
 * Whether a run is eligible to pass a step: played at the lesson's own tempo
 * or faster. Slowing a hard part down until it lands is practice, and good
 * practice — but it is not the part. `clearsLesson` asks the same of a run
 * that clears a lesson.
 *
 * **Judged on the tempo shown** (`shownTempo`), like the mark itself: a run
 * the bar called 78.0 was played at 78, whatever the sixth decimal says. Both
 * sides are read that way, so a lesson is always passable at its own tempo —
 * every tempo the app sets is a whole number, but a stored one need not be.
 */
export function qualifies(runBpm: number, lessonBpm: number): boolean {
  return shownTempo(runBpm) >= shownTempo(lessonBpm);
}

/**
 * Progress after a finished run, at the step `key` names (`stepKey`). Only a
 * qualifying run is counted, and only upward — a worse run later never takes
 * a pass away.
 */
export function withRun(
  progress: CourseProgress,
  key: string,
  accuracy: number,
  runBpm: number,
  lessonBpm: number,
): CourseProgress {
  if (!qualifies(runBpm, lessonBpm)) return progress;
  const was = progress[key];
  if (was !== undefined && was >= accuracy) return progress;
  return { ...progress, [key]: accuracy };
}

/** A step to go to: a part, and which of its steps. */
export interface StepTarget {
  index: number;
  step: Step;
  hand: StepHand;
}

/** What the end-of-run lightbox says about the song, given a finished step. */
export interface StepReport extends SongState {
  /** The part just played, and which of its steps. */
  index: number;
  label: string;
  /** The part as a sentence names it: "Part C", "Cm left hand". */
  title: string;
  hand: StepHand;
  /** The part has one-hand steps — so the hand is worth naming. */
  handed: boolean;
  /** The run counted towards completing — false when it was played slower. */
  qualified: boolean;
  /** This run is what passed the step it was. */
  justPassed: boolean;
  /** And that step was the part's both-hands one, so the part is now complete. */
  partJustPassed: boolean;
  /** This step, passed or not, as it stands now. */
  passed: boolean;
  /**
   * The step after this one: the part's next hand, or after both hands the
   * next part — at the first of its steps not yet passed. Null on the last.
   */
  following: StepTarget | null;
}

export function stepReport(
  course: Course,
  before: CourseProgress,
  after: CourseProgress,
  lessonId: string,
  qualified: boolean,
  hand: StepHand = "BOTH",
  handsOf?: HandsOf,
): StepReport | null {
  const index = course.lessonIds.indexOf(lessonId);
  if (index < 0) return null;
  const was = stepsOf(course, before, handsOf);
  const now = songState(course, after, handsOf);
  const part = now.steps[index];
  const at = part.hands.findIndex((h) => h.hand === hand);
  if (at < 0) return null;
  const wasPassed = was[index].hands[at].state === "passed";
  const passed = part.hands[at].state === "passed";
  const nextHand = part.hands[at + 1];
  const nextPart = now.steps[index + 1];
  const following: StepTarget | null = nextHand
    ? { index, step: part, hand: nextHand.hand }
    : nextPart
      ? { index: index + 1, step: nextPart, hand: handToPlay(nextPart) }
      : null;
  return {
    ...now,
    index,
    label: part.label,
    title: part.title,
    hand,
    handed: part.hands.length > 1,
    qualified,
    justPassed: !wasPassed && passed,
    // The part's own step is its last: both hands, or the one hand of an
    // exercise for one — passing that is what completes the part.
    partJustPassed: !wasPassed && passed && at === part.hands.length - 1,
    passed,
    following,
  };
}

/** What edit mode changes about a song itself: its tempo and key are its sections'. */
export interface SongEdit {
  name?: string;
  hint?: string;
}

/**
 * A song renamed or redescribed. A blank name keeps the old one, for the
 * reason `applyEdit` gives: a card with no name cannot be told apart. A
 * description can be emptied.
 */
export function applySongEdit(course: Course, edit: SongEdit): Course {
  const next: Course = { ...course };
  if (typeof edit.name === "string" && edit.name.trim()) next.name = edit.name.trim();
  if (typeof edit.hint === "string") next.hint = edit.hint.trim();
  return next;
}

/**
 * Songs read back from the store, with anything that no longer holds together
 * dropped.
 *
 * A step whose lesson is gone is removed rather than left as a hole, and a
 * song that ends up with fewer than two steps is not a song any more. Nothing
 * in the store is trusted to be well-formed: it may have been written by an
 * older build, or edited by hand — the same stance `usableImports` takes.
 */
export function usableCourses(saved: unknown, lessonIds: readonly string[]): Course[] {
  if (!Array.isArray(saved)) return [];
  const known = new Set(lessonIds);
  const claimed = new Set<string>();
  const songs = new Set<string>();
  const out: Course[] = [];
  for (const c of saved) {
    if (!c || typeof c !== "object") continue;
    const { id, name, hint, lessonIds: ids } = c as Record<string, unknown>;
    if (typeof id !== "string" || typeof name !== "string" || !Array.isArray(ids)) continue;
    // Songs are found by id — progress, the picker, a card's key — so a
    // second one under an id already taken could only ever be mistaken for
    // the first.
    if (!id || songs.has(id)) continue;
    // A lesson belongs to at most one song, and the first to claim it keeps
    // it — once. Listed twice in one song it is still one step: progress is
    // kept by lesson, so two steps of one lesson are two rows sharing a
    // single score.
    const steps: string[] = [];
    for (const x of ids) {
      if (typeof x !== "string" || !known.has(x) || claimed.has(x) || steps.includes(x)) continue;
      steps.push(x);
    }
    if (steps.length < 2) continue;
    for (const s of steps) claimed.add(s);
    songs.add(id);
    out.push(typeof hint === "string" ? { id, name, hint, lessonIds: steps } : { id, name, lessonIds: steps });
  }
  return out;
}

/**
 * The names and descriptions given to built-in songs, read back from the
 * store: text, by song id, and nothing else.
 */
export function usableSongEdits(saved: unknown): Record<string, SongEdit> {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  const out: Record<string, SongEdit> = {};
  for (const [id, raw] of Object.entries(saved as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const e = raw as Record<string, unknown>;
    const edit: SongEdit = {};
    if (typeof e.name === "string") edit.name = e.name;
    if (typeof e.hint === "string") edit.hint = e.hint;
    out[id] = edit;
  }
  return out;
}

/** Progress read back from the store: numbers in 0..1, keyed by string. */
export function usableProgress(saved: unknown): Record<string, CourseProgress> {
  if (!saved || typeof saved !== "object") return {};
  const out: Record<string, CourseProgress> = {};
  for (const [courseId, p] of Object.entries(saved as Record<string, unknown>)) {
    if (!p || typeof p !== "object") continue;
    const clean: Record<string, number> = {};
    for (const [lessonId, v] of Object.entries(p as Record<string, unknown>)) {
      if (typeof v === "number" && v >= 0 && v <= 1) clean[lessonId] = v;
    }
    out[courseId] = clean;
  }
  return out;
}
