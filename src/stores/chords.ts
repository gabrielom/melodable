import { defineStore } from "pinia";
import { ref } from "vue";
import { usableChordOverrides, withoutLesson } from "@/engine/library";
import { persistGet, persistSet } from "./persist";

/**
 * Chords named by hand, per lesson, per bar.
 *
 * The ribbon is derived (`engine/harmony.ts`), and derivation from a melody
 * alone has a floor it cannot get under: some bars are genuinely ambiguous
 * from their notes, because two chords can be *the same pitch classes* — B6
 * and G♯m7 are one example, E6 and C♯m7 another. Which one a bar is depends on
 * an accompaniment an imported clip does not carry. The derivation picks well
 * and names its answer confidently, and when it is wrong only the player knows
 * it. This is where they say so.
 *
 * Same shape and the same trade as `history`: keyed by lesson id, through the
 * Tauri store plugin, a no-op in a plain browser (invariant 7). Per *lesson*
 * rather than global, because a chord is a fact about the material — unlike
 * `settings.keyOverride`, which is a reading preference and rightly global.
 *
 * A bar with no entry is derived, which is the default and stays the default:
 * nothing is written until the player overrides something.
 */

/** Lesson id -> bar index within the loop -> scale degree 1..7. */
type Overrides = Record<string, Record<number, number>>;

export const useChords = defineStore("chords", () => {
  const byLesson = ref<Overrides>({});

  const save = () => persistSet("chordOverrides", byLesson.value);

  // Until the store has answered, a change is made to what is on screen and
  // kept, to be made again over the saved bars. Laying memory over the saved
  // map instead could add a bar and never take one away — a bar handed back
  // to `AUTO` came back named — and a save made before the answer wrote the
  // few bars in memory over everything the store had kept.
  let early: Array<() => void> | null = [];
  void persistGet<unknown>("chordOverrides").then((stored) => {
    const changes = early ?? [];
    early = null;
    // Checked, not trusted (`usableChordOverrides`): a degree that is not one
    // of the seven reaches the ribbon as a chord with no name to draw.
    byLesson.value = usableChordOverrides(stored);
    for (const again of changes) again();
    if (changes.length) void save();
  });

  /** Make a change now, and save it — or keep it to make again, as above. */
  function change(make: () => void): void {
    make();
    if (early) early.push(make);
    else void save();
  }

  /** Every bar of a lesson named by hand, by bar. Empty where all are derived. */
  function forLesson(lessonId: string): Readonly<Record<number, number>> {
    return byLesson.value[lessonId] ?? {};
  }

  /** Name a bar, or pass null to hand it back to the derivation. */
  function setOverride(lessonId: string, bar: number, degree: number | null): void {
    change(() => {
      const forThis = { ...(byLesson.value[lessonId] ?? {}) };
      if (degree === null) delete forThis[bar];
      else forThis[bar] = degree;
      const next = { ...byLesson.value };
      // An empty map is the same as no map, and leaving one behind would grow
      // the store with rows that say nothing.
      if (Object.keys(forThis).length === 0) delete next[lessonId];
      else next[lessonId] = forThis;
      byLesson.value = next;
    });
  }

  /** Drop a lesson's named chords: it was deleted (handoff 16a). */
  function forget(lessonId: string): void {
    // Nothing to drop and the store has answered: nothing to save either.
    if (!early && !(lessonId in byLesson.value)) return;
    change(() => {
      byLesson.value = withoutLesson(byLesson.value, lessonId);
    });
  }

  return { byLesson, forLesson, setOverride, forget };
});
