import { defineStore } from "pinia";
import { ref } from "vue";
import {
  type Course,
  type CourseProgress,
  type SongEdit,
  applySongEdit,
  usableProgress,
  usableSongEdits,
  withRun,
} from "@/engine/course";
import { BUILTIN_SONGS } from "@/data/songs";
import { persistGet, persistSet } from "./persist";

/**
 * Songs, and how far the player has got in each.
 *
 * Every song ships with the app (`data/songs`). It comes from the code on
 * every launch, as a built-in lesson does, and is here from the start so its
 * steps are never drawn on home as lessons of their own. A name or description
 * the player gives one is kept apart in `builtinSongEdits` and laid over it;
 * `courseProgress` is what they have done with it. The rules are in
 * `engine/course.ts`; this is only where they are kept.
 *
 * **Songs used to be combined by hand in edit mode as well.** That went at the
 * user's word (23 Dec 2026), once songs came as files: a song an older build
 * stored under `courses` is no longer read, so its lessons are cards on home
 * again. The key, and those songs' progress, are left in the store unread
 * rather than deleted.
 */
export const useCourses = defineStore("courses", () => {
  const songs: readonly Course[] = BUILTIN_SONGS.map((s) => s.course);
  const courses = ref<Course[]>([...songs]);
  const progress = ref<Record<string, CourseProgress>>({});

  let edits: Record<string, SongEdit> = {};

  void Promise.all([persistGet<unknown>("courseProgress"), persistGet<unknown>("builtinSongEdits")]).then(
    ([savedProgress, savedEdits]) => {
      // Anything edited or played before the store answered is kept over
      // what it holds.
      edits = { ...usableSongEdits(savedEdits), ...edits };
      courses.value = songs.map((c) => (edits[c.id] ? applySongEdit(c, edits[c.id]) : c));
      progress.value = { ...usableProgress(savedProgress), ...progress.value };
    },
  );

  /** The song a lesson is a step of, if any. */
  function courseOf(lessonId: string): Course | null {
    return courses.value.find((c) => c.lessonIds.includes(lessonId)) ?? null;
  }

  function progressOf(courseId: string): CourseProgress {
    return progress.value[courseId] ?? {};
  }

  /** Every lesson that is a step of some song — the home grid hides these. */
  function members(): Set<string> {
    return new Set(courses.value.flatMap((c) => c.lessonIds));
  }

  /**
   * Rename a song or rewrite its description (edit mode; `applySongEdit`).
   * Its tempo and key are its sections', so they are edited there, not here.
   * The song comes from the code, so the edit is kept apart, as a built-in
   * lesson's is.
   */
  function editCourse(courseId: string, edit: SongEdit): void {
    if (!courses.value.some((c) => c.id === courseId)) return;
    courses.value = courses.value.map((c) => (c.id === courseId ? applySongEdit(c, edit) : c));
    const given: SongEdit = {};
    if (typeof edit.name === "string") given.name = edit.name;
    if (typeof edit.hint === "string") given.hint = edit.hint;
    edits = { ...edits, [courseId]: { ...edits[courseId], ...given } };
    void persistSet("builtinSongEdits", edits);
  }

  /**
   * Count a finished run towards its song, at the step `key` names — a part's
   * hand, or both (`stepKey`). See `withRun` for what counts.
   */
  function record(
    courseId: string,
    key: string,
    accuracy: number,
    runBpm: number,
    lessonBpm: number,
  ): void {
    const was = progressOf(courseId);
    const next = withRun(was, key, accuracy, runBpm, lessonBpm);
    if (next === was) return;
    progress.value = { ...progress.value, [courseId]: next };
    void persistSet("courseProgress", progress.value);
  }

  return {
    courses,
    progress,
    courseOf,
    progressOf,
    members,
    editCourse,
    record,
  };
});
