import { defineStore } from "pinia";
import { ref, watch } from "vue";
import {
  type Course,
  type CourseProgress,
  type SongEdit,
  applySongEdit,
  usableCourses,
  usableProgress,
  usableSongEdits,
  withRun,
} from "@/engine/course";
import { BUILTIN_SONGS } from "@/data/songs";
import { useLessons } from "./lessons";
import { persistGet, persistSet } from "./persist";

/**
 * Songs: lessons combined into steps, and how far the player has got in each.
 *
 * Two persisted keys, kept apart because they change at different rates and
 * mean different things — `courses` is what the player built, `courseProgress`
 * is what they have done with it. The rules are in `engine/course.ts`; this is
 * only where they are kept.
 *
 * The songs that ship with the app (`data/songs`) stand first, and are here
 * from the start so their steps are never drawn on home as lessons of their
 * own. They come from the code, as built-in lessons do, so `courses` never
 * holds them; a name or description the player gives one is kept apart in
 * `builtinSongEdits` and laid over it on every launch. Their progress is kept
 * like any song's.
 */
export const useCourses = defineStore("courses", () => {
  const lessons = useLessons();
  const builtins: readonly Course[] = BUILTIN_SONGS.map((s) => s.course);
  const courses = ref<Course[]>([...builtins]);
  const progress = ref<Record<string, CourseProgress>>({});

  let builtinEdits: Record<string, SongEdit> = {};

  /** The songs the player made — what `courses` saves. */
  const own = () => courses.value.filter((c) => !c.builtin);

  // A song names lessons by id, and an imported lesson is not in the library
  // until the lessons store has read it back — so this waits for that, or it
  // would find every step missing and throw the song away.
  let loading = false;
  watch(
    () => lessons.hydrated,
    (ready) => {
      if (!ready || loading) return;
      loading = true;
      void Promise.all([
        persistGet<unknown>("courses"),
        persistGet<unknown>("courseProgress"),
        persistGet<unknown>("builtinSongEdits"),
      ]).then(([saved, savedProgress, edits]) => {
        builtinEdits = { ...usableSongEdits(edits), ...builtinEdits };
        // A built-in song's steps are its own, so a stored song cannot
        // claim them.
        const free = lessons.lessons
          .map((l) => l.id)
          .filter((id) => !builtins.some((c) => c.lessonIds.includes(id)));
        // Anything combined before the store answered goes after what was
        // saved, rather than being thrown away.
        courses.value = [
          ...builtins.map((c) => (builtinEdits[c.id] ? applySongEdit(c, builtinEdits[c.id]) : c)),
          ...usableCourses(saved, free).filter((c) => !builtins.some((b) => b.id === c.id)),
          ...own(),
        ];
        progress.value = { ...usableProgress(savedProgress), ...progress.value };
      });
    },
    { immediate: true },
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
   * Combine lessons into a song, in the order given. A lesson already in a
   * song is not taken again — it belongs to one — and one given twice is one
   * step, the rule `usableCourses` holds a stored song to.
   */
  function combine(name: string, lessonIds: readonly string[]): Course | null {
    const taken = members();
    const ids = [...new Set(lessonIds)].filter((id) => !taken.has(id));
    if (ids.length < 2) return null;
    const course: Course = {
      id: `course-${Date.now()}-${Math.floor(Math.random() * 1e4)}`,
      name: name.trim() || "Untitled song",
      lessonIds: ids,
    };
    courses.value = [...courses.value, course];
    void persistSet("courses", own());
    return course;
  }

  /**
   * Rename a song or rewrite its description (edit mode; `applySongEdit`).
   * Its tempo and key are its sections', so they are edited there, not here.
   * A built-in song keeps the edit apart, as a built-in lesson does.
   */
  function editCourse(courseId: string, edit: SongEdit): void {
    const c = courses.value.find((x) => x.id === courseId);
    if (!c) return;
    courses.value = courses.value.map((x) => (x === c ? applySongEdit(x, edit) : x));
    if (!c.builtin) {
      void persistSet("courses", own());
      return;
    }
    const given: SongEdit = {};
    if (typeof edit.name === "string") given.name = edit.name;
    if (typeof edit.hint === "string") given.hint = edit.hint;
    builtinEdits = { ...builtinEdits, [courseId]: { ...builtinEdits[courseId], ...given } };
    void persistSet("builtinSongEdits", builtinEdits);
  }

  /**
   * Take a song apart: its sections go back to being lessons of their own on
   * the home grid. Its progress goes with it — a record of which sections of a
   * song were complete means nothing once there is no song, and a song made
   * again from the same lessons starts fresh.
   *
   * A built-in song is not taken apart: it would be back on the next launch,
   * since it comes from the code.
   */
  function split(courseId: string): void {
    if (!courses.value.some((c) => c.id === courseId && !c.builtin)) return;
    courses.value = courses.value.filter((c) => c.id !== courseId);
    const { [courseId]: _gone, ...rest } = progress.value;
    progress.value = rest;
    void persistSet("courses", own());
    void persistSet("courseProgress", progress.value);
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
    combine,
    editCourse,
    split,
    record,
  };
});
