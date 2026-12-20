/**
 * The songs that ship with the app, in the order their cards stand on home.
 *
 * Each is a song file (`engine/song-file.ts`): one MIDI, and the sections it
 * is learned in. It is read into a lesson per section and the song over them,
 * which is exactly what edit mode makes when lessons are combined, so the
 * trainer, the scorer and the run history never learn where a song came from.
 * A song here is kept the way a built-in lesson is: it comes from the code on
 * every launch and is never written to the store, and what the player changes
 * about it is laid over it (the courses and lessons stores).
 *
 * **Ids are the file's and the section's names**, never a place in the list:
 * a step's run history and its pass are kept under its lesson's id, and a plan
 * that is reordered or added to should leave each step's record with it. So
 * two sections of one song may not share a name, which the tests hold them to.
 *
 * These are transcriptions of recorded music, here for the author's own
 * practice (their decision of 20 Dec 2026). The licence in `LICENSE` is for
 * the code and does not extend to them.
 */

import type { Course } from "@/engine/course";
import { readSongFile, songLessons } from "@/engine/song-file";
import type { Lesson } from "@/engine/types";
import elDiaPractice from "./el-dia-de-mi-suerte-practice.json?raw";
import elDiaPerformance from "./el-dia-de-mi-suerte-performance.json?raw";

export interface BuiltinSong {
  course: Course;
  /** Its sections, in order, the last being the whole song. */
  lessons: Lesson[];
}

/** "Cm right hand without octaves" → "cm-right-hand-without-octaves". */
export function slug(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** A song file read in, under `builtin-<file>`, its steps under the song's id and their names. */
function builtinSong(file: string, text: string): BuiltinSong {
  const id = `builtin-${file}`;
  const song = readSongFile(text);
  const built = songLessons(song, (i) => `${id}-${slug(song.sections[i].name)}`);
  const course: Course = {
    id,
    name: built.name,
    lessonIds: built.lessons.map((l) => l.id),
    names: built.names,
    builtin: true,
  };
  if (built.hint) course.hint = built.hint;
  return { course, lessons: built.lessons };
}

export const BUILTIN_SONGS: BuiltinSong[] = [
  builtinSong("el-dia-de-mi-suerte-practice", elDiaPractice),
  builtinSong("el-dia-de-mi-suerte-performance", elDiaPerformance),
];
