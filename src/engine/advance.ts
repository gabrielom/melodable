/**
 * Clearing a lesson.
 *
 * Outside a song the library moves on by itself: one strong run of a lesson,
 * at its own tempo or faster, clears it, and the next lesson is selected when
 * that run's summary is left. A lesson is a whole run of some sixteen bars, so
 * one clean pass is a real result — there is no streak to build, and nothing
 * here remembers a run.
 *
 * Tempo is the player's to set. This reads the tempo a run was played at and
 * never changes one.
 */

import { qualifies } from "./course";

/** Share of a run that has to land to clear its lesson. */
export const CLEAR_MARK = 0.9;

/** Whether a finished run clears its lesson. */
export function clearsLesson(accuracy: number, runBpm: number, lessonBpm: number): boolean {
  return accuracy >= CLEAR_MARK && qualifies(runBpm, lessonBpm);
}
