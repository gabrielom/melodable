import { defineStore } from "pinia";
import { ref } from "vue";
import { usableHistory, withoutLesson } from "@/engine/library";
import { persistGet, persistSet } from "./persist";

/**
 * Practice history: what you scored, per exercise, across sittings.
 *
 * The end-of-run summary asks "am I getting better", and that question needs
 * more than one run to answer — so this is the first thing in the app that has
 * to outlive the process. Invariant 7 still holds: it goes through the Tauri
 * store plugin like settings do, and is a no-op in a plain browser.
 *
 * Only the accuracies are kept, oldest first. Not timestamps, not tempos, not
 * per-lane figures: the chart draws a sequence of numbers and nothing else
 * reads this.
 *
 * **The key is the exercise, which is not always the lesson** (`stepKey`): a
 * lesson's own id for a run with both hands, `id#R` or `id#L` for one hand of
 * a song part. A right hand alone and both hands together are different
 * exercises, and one chart mixing them would climb and fall with whichever
 * was played last.
 */

/**
 * How many attempts are kept and drawn.
 *
 * Twenty-eight is what the design's chart holds: 588px of plot over 27 gaps
 * is the "≈21px between dots" it measures, and a full history then spans the
 * plot exactly as the frame draws it. The handoff also mentions ~40 as where
 * `3.1r` dots would start touching — that is a ceiling, not a target, and
 * drawing 40 would overrun the plot at the spacing it specifies.
 *
 * Past the cap the oldest is dropped rather than the spacing squeezed.
 * Keeping exactly what is drawn also stops the store growing without bound.
 */
export const MAX_ATTEMPTS = 28;

type History = Record<string, number[]>;

export const useHistory = defineStore("history", () => {
  /** Accuracies 0..1, oldest first, per step key. */
  const byLesson = ref<History>({});

  // Nothing is saved until the store has answered: a write before then held
  // only the runs in memory and went over every run the store had kept.
  let loaded = false;
  /**
   * Lessons deleted before the store answered. Their saved runs are not here
   * to drop yet, so they are dropped when they arrive: this was the one
   * mutation of the six stores that did not hold in that gap, and a deleted
   * clip's history came back with the store's answer.
   */
  const forgotten: string[] = [];
  void persistGet<unknown>("history").then((stored) => {
    // Checked, not trusted (`usableHistory`). A run recorded before the store
    // answered must not be thrown away, so saved attempts go *before*
    // whatever is already in memory.
    let saved = usableHistory(stored, MAX_ATTEMPTS);
    for (const id of forgotten) saved = withoutLesson(saved, id);
    const merged: History = { ...saved };
    for (const [id, live] of Object.entries(byLesson.value)) {
      merged[id] = [...(saved[id] ?? []), ...live].slice(-MAX_ATTEMPTS);
    }
    const pending = Object.keys(byLesson.value).length > 0 || forgotten.length > 0;
    byLesson.value = merged;
    loaded = true;
    if (pending) void persistSet("history", merged);
  });

  /** Every attempt at an exercise, oldest first. Empty before the first run. */
  function attempts(key: string): readonly number[] {
    return byLesson.value[key] ?? [];
  }

  /** Best accuracy so far, or null if it has never been run. */
  function best(key: string): number | null {
    const runs = attempts(key);
    return runs.length ? Math.max(...runs) : null;
  }

  /** Add a finished run. Read it back through `attempts`. */
  function record(key: string, accuracy: number): void {
    const next = [...attempts(key), accuracy].slice(-MAX_ATTEMPTS);
    byLesson.value = { ...byLesson.value, [key]: next };
    if (loaded) void persistSet("history", byLesson.value);
  }

  /**
   * Drop every run of a lesson, both hands and each hand alone: the lesson
   * was deleted (handoff 16a), and its id will never be used again.
   */
  function forget(lessonId: string): void {
    if (!loaded) forgotten.push(lessonId);
    const next = withoutLesson(byLesson.value, lessonId);
    if (Object.keys(next).length === Object.keys(byLesson.value).length) return;
    byLesson.value = next;
    if (loaded) void persistSet("history", byLesson.value);
  }

  return { byLesson, attempts, best, record, forget };
});
