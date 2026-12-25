import { defineStore } from "pinia";
import { computed, ref } from "vue";
import type { Lesson } from "@/engine/types";
import { stepHandsFor, type StepHand } from "@/engine/hands";
import { BUILTIN_LESSONS } from "@/data/lessons";
import { BUILTIN_SONGS } from "@/data/songs";
import { isDeletable, usableImports } from "@/engine/library";
import {
  applyEdit,
  derivedKey,
  lessonKey,
  mergeBuiltinEdit,
  usableEdits,
  type LessonEdit,
} from "@/engine/lesson-edit";
import { persistGet, persistSet } from "./persist";

/**
 * The lesson library and where the player currently is in it. The built-in
 * progression seeds the list, then the sections of the built-in songs (which
 * the home grid shows as their songs); MIDI imports are appended at runtime.
 * Selection and advancement live here so the trainer and the home screen
 * share one source of truth.
 */
/**
 * Every built-in as the code gives it, by id. A built-in on screen is this
 * with the player's edits laid over it, and is always made from this — never
 * from the lesson already edited — so that taking an edit back gives back
 * what the code said.
 */
const PRISTINE: readonly Lesson[] = [...BUILTIN_LESSONS, ...BUILTIN_SONGS.flatMap((s) => s.lessons)];
const PRISTINE_BY_ID = new Map(PRISTINE.map((l) => [l.id, l]));

const SECTIONS = new Set(BUILTIN_SONGS.flatMap((s) => s.course.lessonIds));

/**
 * An edit, as the lesson it is made to takes it. **A song's section keeps the
 * tempo its song file gives it**: the file climbs from step to step (El Día
 * de Mi Suerte from 80 to 198), and a pass is judged at each one's own. The
 * song's card had a tempo field until 25 Dec 2026, which set every section to
 * one number, so an older build may have saved that number for all of them.
 * It is dropped here, on the way in and on the way back from the store, and
 * nothing on screen could take it back otherwise.
 */
function editFor(id: string, edit: LessonEdit): LessonEdit {
  if (!SECTIONS.has(id)) return edit;
  const { bpm: _, ...rest } = edit;
  return rest;
}

export const useLessons = defineStore("lessons", () => {
  const lessons = ref<Lesson[]>([...PRISTINE]);
  const currentIndex = ref(0);
  const hydrated = ref(false);

  const current = computed(() => lessons.value[currentIndex.value] ?? lessons.value[0]);

  /**
   * Which hand the current lesson is being played with: one, when it is a song
   * part's one-hand step (handoff 15), and both otherwise. Chosen with the
   * lesson, and back to both whenever a lesson is chosen without one — it is a
   * way of playing *this* part, and means nothing for the next.
   */
  const hand = ref<StepHand>("BOTH");

  /**
   * The hand a lesson is played with when `wanted` is asked for: that, unless
   * the lesson is played one way only — an exercise for one hand
   * (`Lesson.hand`) is that hand wherever it is opened from.
   */
  function handFor(l: Lesson | undefined, wanted: StepHand): StepHand {
    if (!l) return wanted;
    const steps = stepHandsFor(l);
    return steps.length === 1 ? steps[0] : wanted;
  }

  /** Where each lesson stands in the list, by id. Every lookup by id reads it. */
  const indices = computed(() => new Map(lessons.value.map((l, i) => [l.id, i])));

  /** The lesson with this id, if the library has it. */
  const byId = (id: string): Lesson | undefined => lessons.value[indices.value.get(id) ?? -1];

  /** A lesson was chosen before the store answered: it outranks the saved one. */
  let selectedEarly = false;

  /**
   * Choose a lesson by its place in the list, and the hand it is played with.
   * Every choice of a lesson comes through here, so it is also where the
   * choice is saved.
   */
  function selectIndex(i: number, withHand: StepHand = "BOTH"): void {
    if (!lessons.value[i]) return;
    const changed = currentIndex.value !== i;
    currentIndex.value = i;
    hand.value = handFor(current.value, withHand);
    if (!hydrated.value) selectedEarly = true;
    else if (changed) void persistSet("lastLessonId", current.value.id);
  }

  function selectId(id: string, withHand: StepHand = "BOTH"): void {
    selectIndex(indices.value.get(id) ?? -1, withHand);
  }

  /**
   * Advance to the next lesson; returns it, or null if already at the last.
   *
   * `skip` passes over lessons that are not on the home grid on their own — a
   * step of a song is reached through its song, never by falling into it from
   * the lesson before.
   */
  function advance(skip: (l: Lesson) => boolean = () => false): Lesson | null {
    for (let i = currentIndex.value + 1; i < lessons.value.length; i++) {
      if (skip(lessons.value[i])) continue;
      selectIndex(i);
      return current.value;
    }
    return null;
  }

  /**
   * The steps a song part is learned in, by lesson id: right hand, left hand
   * and both for a piano part with notes in both hands (handoff 15), both
   * alone for everything else. Read off the lesson, so it follows an edit or
   * an import.
   */
  function stepHandsOf(id: string): StepHand[] {
    const l = byId(id);
    return l ? stepHandsFor(l) : ["BOTH"];
  }

  /**
   * Edits made to built-in lessons. A built-in comes from the code rather than
   * the store, so what the player changed about it is kept apart and laid
   * over it on every launch. An import is simply saved as edited.
   */
  let builtinEdits: Record<string, LessonEdit> = {};

  /**
   * The edits made to built-ins before the store answered, in order, to be
   * laid over the saved ones when it does. Kept as they were made rather than
   * merged: `AUTO` is the taking away of a key edit, and until the saved
   * edits are here there is nothing to take it from.
   */
  const early: [id: string, edit: LessonEdit][] = [];

  /** Save the imported clips, in the order they were added. */
  const saveImports = () =>
    persistSet(
      "importedLessons",
      lessons.value.filter((l) => l.source === "midi-import"),
    );

  /**
   * Append a lesson (e.g. a MIDI import) and select it.
   *
   * Imports are kept across launches (M7). They used to live for the session
   * only, which left `history` holding runs for a lesson that no longer
   * existed and dropped the player back to a built-in on every relaunch.
   *
   * **Nothing is saved until the store has answered** — here, or in a delete
   * or an edit. A write before then held only what was in memory, and went
   * over everything the store had kept; what was done meanwhile is merged in
   * and saved when it answers (below).
   */
  function addLesson(lesson: Lesson): void {
    lessons.value = [...lessons.value, lesson];
    selectIndex(lessons.value.length - 1);
    if (hydrated.value) void saveImports();
  }

  /**
   * Delete an imported clip (handoff 16a), and nothing else (`isDeletable`):
   * a built-in would be back from the code on the next launch. Says whether
   * anything was deleted.
   *
   * The lesson the player is on stays the one they are on, its index moving
   * down if the clip stood before it. If the clip *was* that lesson, the
   * library's first lesson is, as on a first launch.
   */
  function removeLesson(id: string): boolean {
    const i = indices.value.get(id);
    if (i === undefined || !isDeletable(lessons.value[i])) return false;
    const was = currentIndex.value;
    lessons.value = lessons.value.filter((_, j) => j !== i);
    if (i < was) currentIndex.value = was - 1;
    else if (i === was) selectIndex(0);
    if (hydrated.value) void saveImports();
    return true;
  }

  /**
   * Change the name, description, tempo or key of several lessons at once: a
   * song's key is its sections', so setting it on the song sets it on every
   * one. The library is replaced once and saved once, however long the list.
   *
   * Each lesson is *replaced*, not mutated, so anything watching it by
   * identity — the trainer resets on exactly that — sees the change.
   */
  function editLessons(ids: readonly string[], edit: LessonEdit): void {
    const next = [...lessons.value];
    let imports = false;
    let builtins = false;
    for (const id of ids) {
      const i = indices.value.get(id);
      if (i === undefined) continue;
      const pristine = PRISTINE_BY_ID.get(id);
      if (pristine) {
        const own = editFor(id, edit);
        if (!hydrated.value) early.push([id, own]);
        builtinEdits[id] = mergeBuiltinEdit(builtinEdits[id], own);
        next[i] = applyEdit(pristine, builtinEdits[id]);
        builtins = true;
      } else {
        next[i] = applyEdit(next[i], edit);
        imports = true;
      }
    }
    if (!imports && !builtins) return;
    lessons.value = next;
    if (!hydrated.value) return;
    if (imports) void saveImports();
    if (builtins) void persistSet("builtinEdits", { ...builtinEdits });
  }

  /** Change one lesson's name, description, tempo or key (edit mode on home). */
  function editLesson(id: string, edit: LessonEdit): void {
    editLessons([id], edit);
  }

  /**
   * The key `AUTO` hands a lesson back to, which a card's menu names beside
   * the word: what the code gave a built-in (a song file's key for its
   * sections, else its notes' own), and an import's own notes.
   */
  function autoKeyOf(lesson: Lesson): number {
    const pristine = PRISTINE_BY_ID.get(lesson.id);
    return pristine ? lessonKey(pristine) : derivedKey(lesson);
  }

  // Restore the library, then the lesson the player was last on. Order
  // matters: `lastLessonId` may name an import, which has to be back in the
  // list before it can be selected. Whatever was done before the store
  // answered is laid over what it kept, field by field, and then saved: an
  // edit over the saved edits to the same lesson, a clip imported meanwhile
  // after the saved ones, a lesson already chosen over the saved one.
  void Promise.all([
    persistGet<unknown>("importedLessons"),
    persistGet<string>("lastLessonId"),
    persistGet<unknown>("builtinEdits"),
  ]).then(([saved, id, edits]) => {
    // Each saved edit goes through the same merge an edit made now does, so a
    // `key: null` an older build saved for a song's sections is read as what
    // it was meant as: no key edit.
    builtinEdits = Object.fromEntries(
      Object.entries(usableEdits(edits)).map(([id, edit]) => [
        id,
        mergeBuiltinEdit(undefined, editFor(id, edit)),
      ]),
    );
    for (const [key, edit] of early) builtinEdits[key] = mergeBuiltinEdit(builtinEdits[key], edit);
    const added = lessons.value.filter((l) => l.source === "midi-import");
    const builtins = PRISTINE.map((l) => (builtinEdits[l.id] ? applyEdit(l, builtinEdits[l.id]) : l));
    const selected = selectedEarly ? current.value.id : id;
    // A store written by an older build, or edited by hand, is not trusted to
    // be well-formed — a lesson with no notes would not fail here, it would
    // fail three screens later inside the scorer.
    const imports = usableImports(
      saved,
      lessons.value.map((l) => l.id),
    );
    lessons.value = [...builtins, ...imports, ...added];
    if (selectedEarly) void persistSet("lastLessonId", selected);
    if (selected) selectId(selected, hand.value);
    hydrated.value = true;
    if (added.length) void saveImports();
    if (early.length) void persistSet("builtinEdits", { ...builtinEdits });
  });

  return {
    lessons,
    byId,
    hydrated,
    currentIndex,
    current,
    hand,
    selectIndex,
    selectId,
    advance,
    stepHandsOf,
    addLesson,
    removeLesson,
    editLesson,
    editLessons,
    autoKeyOf,
  };
});
