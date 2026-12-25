/**
 * The built-in lessons, in progression order (easy → hard): six for the pads
 * and one for the piano. Leaving the summary of a run that cleared one
 * (`clearsLesson`) moves on to the next, and the home screen lets the player
 * jump anywhere. Imported clips are appended to the runtime list by the
 * lessons store; this file is only what ships.
 */

import type { Lesson } from "@/engine/types";
import fourOnTheFloor from "./four-on-the-floor.json";
import backbeat from "./backbeat.json";
import eighthNoteHats from "./eighth-note-hats.json";
import offBeatHats from "./off-beat-hats.json";
import syncopatedGroove from "./syncopated-groove.json";
import tomFill from "./tom-fill.json";
import firstChords from "./first-chords.json";

export const BUILTIN_LESSONS: Lesson[] = [
  fourOnTheFloor as Lesson,
  backbeat as Lesson,
  eighthNoteHats as Lesson,
  offBeatHats as Lesson,
  syncopatedGroove as Lesson,
  tomFill as Lesson,
  firstChords as Lesson,
];
