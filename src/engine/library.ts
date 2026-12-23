/**
 * Restoring what the store holds (M7): the lesson library, the run history
 * and the chords named by hand.
 *
 * All of it is persisted, which means it comes back from a file that a
 * previous build wrote and that nothing stops the player editing. Anything
 * that reaches `Scorer`, `Transport` or a chart has to be the shape they
 * expect, so it is checked here rather than trusted — a lesson with no notes
 * or no bar length would not fail at the store, it would fail three screens
 * later. (Songs and their progress are checked the same way, beside their
 * rules: `usableCourses` and `usableProgress` in `course.ts`.)
 */

import type { Lesson, NoteEvent } from "@/engine/types";
import { GRIDS } from "@/engine/quantize";
import { isStepKeyOf } from "@/engine/course";

function isNote(n: unknown): n is NoteEvent {
  if (!n || typeof n !== "object") return false;
  const e = n as Partial<NoteEvent>;
  return (
    typeof e.time === "number" &&
    Number.isFinite(e.time) &&
    // Before the pattern's first beat is the count-in, where nothing is played.
    e.time >= 0 &&
    typeof e.pitch === "number" &&
    Number.isInteger(e.pitch) &&
    e.pitch >= 0 &&
    e.pitch <= 127 &&
    // A length is optional — and JSON writes one that was not a number as
    // `null`, which every reader takes for none — but one that is there has
    // to be a length: the staff spells it into figures.
    (e.duration == null ||
      (typeof e.duration === "number" && Number.isFinite(e.duration) && e.duration >= 0))
  );
}

/** Is this stored value a lesson the rest of the app can actually run? */
export function isUsableLesson(value: unknown): value is Lesson {
  if (!value || typeof value !== "object") return false;
  const l = value as Partial<Lesson>;
  return (
    typeof l.id === "string" &&
    l.id.length > 0 &&
    typeof l.name === "string" &&
    (l.instrument === "pads" || l.instrument === "piano") &&
    typeof l.bpm === "number" &&
    l.bpm > 0 &&
    Number.isFinite(l.bpm) &&
    typeof l.bars === "number" &&
    Number.isInteger(l.bars) &&
    l.bars > 0 &&
    typeof l.beatsPerBar === "number" &&
    Number.isInteger(l.beatsPerBar) &&
    l.beatsPerBar > 0 &&
    Array.isArray(l.notes) &&
    l.notes.length > 0 &&
    l.notes.every(isNote) &&
    // An exercise's hand, which only a song file sets: one of the three, or
    // none (`null` included, as for a length). Anything else is not a way of
    // playing the lesson that `stepHandsFor` knows.
    (l.hand == null || l.hand === "R" || l.hand === "L" || l.hand === "BOTH") &&
    // A grid a song file's section was put on: one the quantizer offers, or
    // none. Any other number would snap every note to a beat no grid has.
    (l.grid == null || GRIDS.includes(l.grid))
  );
}

/**
 * The stored imports worth adding back, in order.
 *
 * Drops anything malformed, anything whose id is already in the library — a
 * built-in that gained an import's id would otherwise be shadowed — and
 * anything duplicated inside the stored list itself.
 */
export function usableImports(saved: unknown, knownIds: Iterable<string>): Lesson[] {
  if (!Array.isArray(saved)) return [];
  const seen = new Set(knownIds);
  const out: Lesson[] = [];
  for (const entry of saved) {
    if (!isUsableLesson(entry) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    out.push(entry);
  }
  return out;
}

/**
 * Whether a lesson can be deleted (handoff 16a, from edit mode): an imported
 * clip, and only while no song is made of it.
 *
 * A built-in comes from the code and would be back on the next launch, and
 * keeping every one of them is also what keeps the library from ever being
 * empty, a screen nobody has drawn. A song's section is not deleted from
 * under its song, which would be left with a step it cannot play: the song is
 * split first, and then its parts are lessons like any other.
 */
export function isDeletable(
  lesson: Pick<Lesson, "id" | "source">,
  songs: readonly { readonly lessonIds: readonly string[] }[],
): boolean {
  return lesson.source === "midi-import" && !songs.some((c) => c.lessonIds.includes(lesson.id));
}

/**
 * A record kept by lesson, without one lesson's entries: the lesson's own id,
 * and for a record kept by step (run history, `stepKey`) its one-hand steps
 * too. A deleted clip's id is never used again, so whatever was kept under it
 * would only be weight in the store.
 */
export function withoutLesson<T>(record: Readonly<Record<string, T>>, lessonId: string): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!isStepKeyOf(key, lessonId)) out[key] = value;
  }
  return out;
}

/**
 * Run history read back from the store: accuracies 0..1, oldest first, per
 * step key, and no more of each than is kept (`keep`).
 *
 * The chart draws these and `best` takes their maximum, and both read
 * whatever they are handed as a number: a `null` — what JSON writes for a
 * `NaN` — counts as a run of 0%, and a string that is no number makes the
 * lesson's best `NaN` and breaks the chart's line.
 */
export function usableHistory(saved: unknown, keep: number): Record<string, number[]> {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  const out: Record<string, number[]> = {};
  for (const [key, runs] of Object.entries(saved as Record<string, unknown>)) {
    if (!Array.isArray(runs)) continue;
    const clean = runs.filter(
      (v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1,
    );
    if (clean.length > 0) out[key] = clean.slice(-keep);
  }
  return out;
}

/**
 * Chords named by hand, read back from the store: lesson id → bar of the
 * lesson's pattern → scale degree 1..7.
 *
 * A degree that is not one of the seven has no triad to name, and a bar that
 * is not a bar is never looked up, so both are dropped — and a lesson left
 * with nothing named is left out, as `setOverride` leaves it.
 */
export function usableChordOverrides(saved: unknown): Record<string, Record<number, number>> {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  const out: Record<string, Record<number, number>> = {};
  for (const [id, bars] of Object.entries(saved as Record<string, unknown>)) {
    if (!bars || typeof bars !== "object" || Array.isArray(bars)) continue;
    const clean: Record<number, number> = {};
    for (const [bar, degree] of Object.entries(bars as Record<string, unknown>)) {
      const at = Number(bar);
      if (!Number.isInteger(at) || at < 0) continue;
      if (typeof degree !== "number" || !Number.isInteger(degree)) continue;
      if (degree < 1 || degree > 7) continue;
      clean[at] = degree;
    }
    if (Object.keys(clean).length > 0) out[id] = clean;
  }
  return out;
}
