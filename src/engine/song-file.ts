/**
 * A song file: one MIDI, and the sections a piece is learned in.
 *
 * A practice plan written down so it can be imported like a clip — the
 * transcription byte for byte, and a list of sections, each a stretch of its
 * bars played one way: a hand or both, with or without the hand's octave
 * doublings, at a tempo of its own. Importing one makes a song exactly like
 * one combined in edit mode — a lesson per section, in order, the last being
 * the whole piece — so the trainer, the scorer and the run history never learn
 * that a lesson came from a file. What a file adds is what edit mode cannot
 * say: a name for each step, and one hand for an exercise that is for one.
 *
 * **Every section is a reading of the one MIDI, never a copy edited by hand**
 * (the user's spec: "represent exercises as transformations of the source
 * MIDI"). The source is kept as it was exported, so a progression for another
 * song is a new list, not a folder of new clips.
 *
 * **Nothing here knows any song.** A file names its bars; which notes a
 * stretch holds, which hand plays each and what an octave doubling is are the
 * same rules for every piece. The files themselves are not in the repository:
 * the one this was written for is someone's transcription, and the repository
 * is public.
 *
 * The format, as JSON:
 *
 *     {
 *       "format": "melodable-song", "version": 1,
 *       "name": "…", "hint": "…",          // the song's card
 *       "midi": "<base64 of the .mid>",
 *       "bpm": 200,                        // optional: else the MIDI's own
 *       "key": -3,                         // optional: fifths, else read off the MIDI
 *       "sections": [
 *         { "name": "Cm left hand", "bars": [17, 17], "hand": "L",
 *           "bpm": 80, "repeats": 16 },
 *         { "name": "Cm right hand without octaves", "bars": [17, 17],
 *           "hand": "R", "octaves": false, "bpm": 80, "repeats": 16 },
 *         …
 *         { "name": "G left hand", "bars": [20, 20], "hand": "L",
 *           "optional": false, "bpm": 80 },
 *         …
 *         { "name": "Complete song" }      // the last is the whole song
 *       ],
 *       "optional": [                      // optional: notes a section may leave out
 *         { "bar": 20, "beat": 1.75, "pitch": 60, "hand": "L" }
 *       ]
 *     }
 *
 * **Bars are the file's own**, counted from 1 at its first tick, empty or not
 * — the numbers any sequencer or notation program shows for it. The importer
 * leaves a clip's leading empty bars off (`MidiAnalysis.leadBars`), so a
 * section is moved back by those here. `bars` absent is the whole file.
 *
 * **Optional notes are named, never guessed.** A transcription can mark notes
 * a player may leave out — a quick passing note, a pickup it is unsure of —
 * and a first exercise is clearer without them. The file lists each by its bar,
 * its beat in the bar (counted from 1 in quarter notes, so 1.75 is the last
 * sixteenth of beat one), its MIDI pitch and, where both hands could have it,
 * its hand. A section with `"optional": false` leaves those out, and a note of
 * the same hand that ends where one starts runs on through it, so the rhythm
 * reads as the plain figure rather than as a gap; with nothing ending there it
 * is a rest. A listed note the MIDI does not have is an error, not a no-op: the
 * list is written by hand and a typo should say so.
 */

import { midiToLesson, parseMidiFile } from "./midi-file";
import { gridFor, momentsOf, snapTo } from "./quantize";
import { HAND_TITLE, TOGETHER, handsOf, type Hand, type StepHand } from "./hands";
import { KEY_RANGE, lessonKey } from "./lesson-edit";
import { noteName } from "./pitch";
import { TEMPO_MAX, TEMPO_MIN, type Lesson, type NoteEvent } from "./types";

export const SONG_FORMAT = "melodable-song";
export const SONG_VERSION = 1;

/** Runs a section may ask for — the cap `lessonRepeats` keeps. */
const MAX_SECTION_REPEATS = 64;

/** One section: a stretch of the file's bars, played one way. */
export interface SongSection {
  /** What the step is called: "Cm left hand", "Intro". */
  name: string;
  /** First and last bar, the file's own, inclusive. Absent: the whole file. */
  bars?: [number, number];
  /**
   * The one way it is played: a hand (the other played back and greyed) or
   * both, with no one-hand steps. Absent, a section with notes in both hands
   * is learned right, left, then both, like any song part.
   */
  hand?: StepHand;
  /** False: the octave doublings of the hand or hands played are left out. */
  octaves?: boolean;
  /** False: the file's optional notes are left out (`SongFile.optional`). */
  optional?: boolean;
  /** Its own tempo — where a run starts, and what a pass is judged at. */
  bpm?: number;
  /** Times the stretch plays in one run. Absent, derived as for any clip. */
  repeats?: number;
  /** The card's description. Absent, it says which bars and how. */
  hint?: string;
}

/** A note a section may leave out, by where it stands in the file. */
export interface OptionalNote {
  /** The file's own bar, as `SongSection.bars` counts them. */
  bar: number;
  /** Where in the bar, from 1, in quarter notes: 1.75 is the last sixteenth of beat one. */
  beat: number;
  /** MIDI note number. */
  pitch: number;
  /** Which hand, where both could play that pitch at that moment. */
  hand?: Hand;
}

export interface SongFile {
  name: string;
  hint?: string;
  /** The MIDI, exactly as it was exported. */
  midi: Uint8Array;
  bpm?: number;
  key?: number;
  sections: SongSection[];
  /** Notes a section with `optional: false` leaves out. */
  optional?: OptionalNote[];
}

/** What importing a song file adds: a lesson per section, and the song they make. */
export interface SongBuild {
  name: string;
  hint?: string;
  lessons: Lesson[];
  /** Each step's name, index for index with `lessons` (`Course.names`). */
  names: string[];
}

// ------------------------------------------------------------------ base64

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * Base64 to bytes, or null for text that is not base64. Line breaks and
 * spaces are allowed, since an editor may wrap a long line.
 */
export function fromBase64(text: string): Uint8Array | null {
  const s = text.replace(/\s+/g, "").replace(/=+$/, "");
  if (s.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let bits = 0;
  let acc = 0;
  let o = 0;
  for (const ch of s) {
    const v = B64.indexOf(ch);
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out;
}

/** Bytes to base64 — what a song file's `midi` holds. */
export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64[n & 63] : "=";
  }
  return out;
}

// ----------------------------------------------------------------- reading

/** A section as the error messages name it: `Section 3 ("Cm right hand")`. */
const which = (i: number, name: unknown) =>
  typeof name === "string" && name.trim() ? `Section ${i + 1} ("${name.trim()}")` : `Section ${i + 1}`;

const isWhole = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const isTempo = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= TEMPO_MIN && v <= TEMPO_MAX;

/**
 * Read a song file's text, or throw an error that says what is wrong with it
 * in words — the import dialog shows the message as it is.
 *
 * Checked field by field, like everything read back from the store: a file is
 * text anyone can edit, and a section with no bars to stand on would not fail
 * here but three screens later.
 */
export function readSongFile(text: string): SongFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("This is not a song file: it is not JSON.");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("This is not a song file.");
  }
  const f = raw as Record<string, unknown>;
  if (f.format !== SONG_FORMAT) throw new Error(`This is not a song file: it does not say "${SONG_FORMAT}".`);
  if (f.version !== SONG_VERSION) {
    throw new Error(
      isWhole(f.version) && f.version > SONG_VERSION
        ? "This song file was written by a newer Melodable."
        : "This song file has no version this Melodable reads.",
    );
  }
  if (typeof f.name !== "string" || !f.name.trim()) throw new Error("The song file has no name.");
  if (f.hint !== undefined && typeof f.hint !== "string") throw new Error("The song's description is not text.");
  const midi = typeof f.midi === "string" ? fromBase64(f.midi) : null;
  if (!midi || midi.length === 0) throw new Error("The song file's MIDI is missing or is not base64.");
  if (f.bpm !== undefined && !isTempo(f.bpm)) {
    throw new Error(`The song's tempo has to be a number from ${TEMPO_MIN} to ${TEMPO_MAX}.`);
  }
  if (f.key !== undefined && !(isWhole(f.key) && f.key >= KEY_RANGE.min && f.key <= KEY_RANGE.max)) {
    throw new Error("The song's key has to be a whole number of fifths, from -7 to 7.");
  }
  if (!Array.isArray(f.sections) || f.sections.length < 2) {
    throw new Error("A song file needs at least two sections: a song is parts, then the whole.");
  }

  const sections: SongSection[] = f.sections.map((entry, i) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`${which(i, null)} is not a section.`);
    const s = entry as Record<string, unknown>;
    const name = which(i, s.name);
    if (typeof s.name !== "string" || !s.name.trim()) throw new Error(`${name} has no name.`);
    const out: SongSection = { name: s.name.trim() };
    if (s.bars !== undefined) {
      const b = s.bars;
      if (!Array.isArray(b) || b.length !== 2 || !isWhole(b[0]) || !isWhole(b[1]) || b[0] < 1 || b[1] < b[0]) {
        throw new Error(`${name}: "bars" has to be a first and a last bar, like [17, 24].`);
      }
      out.bars = [b[0], b[1]];
    }
    if (s.hand !== undefined) {
      if (s.hand !== "R" && s.hand !== "L" && s.hand !== "BOTH") {
        throw new Error(`${name}: "hand" has to be "R", "L" or "BOTH".`);
      }
      out.hand = s.hand;
    }
    if (s.octaves !== undefined) {
      if (typeof s.octaves !== "boolean") throw new Error(`${name}: "octaves" has to be true or false.`);
      out.octaves = s.octaves;
    }
    if (s.optional !== undefined) {
      if (typeof s.optional !== "boolean") throw new Error(`${name}: "optional" has to be true or false.`);
      out.optional = s.optional;
    }
    if (s.bpm !== undefined) {
      if (!isTempo(s.bpm)) throw new Error(`${name}: its tempo has to be a number from ${TEMPO_MIN} to ${TEMPO_MAX}.`);
      out.bpm = s.bpm;
    }
    if (s.repeats !== undefined) {
      if (!isWhole(s.repeats) || s.repeats < 1 || s.repeats > MAX_SECTION_REPEATS) {
        throw new Error(`${name}: "repeats" has to be a whole number from 1 to ${MAX_SECTION_REPEATS}.`);
      }
      out.repeats = s.repeats;
    }
    if (s.hint !== undefined) {
      if (typeof s.hint !== "string") throw new Error(`${name}: its description is not text.`);
      out.hint = s.hint;
    }
    return out;
  });

  const file: SongFile = { name: f.name.trim(), midi, sections };
  if (typeof f.hint === "string" && f.hint.trim()) file.hint = f.hint.trim();
  if (f.bpm !== undefined) file.bpm = f.bpm as number;
  if (f.key !== undefined) file.key = f.key as number;
  if (f.optional !== undefined) file.optional = readOptional(f.optional);
  return file;
}

/** The file's `optional` list, entry by entry, or an error naming the entry. */
function readOptional(list: unknown): OptionalNote[] {
  if (!Array.isArray(list)) throw new Error(`The song file's "optional" has to be a list of notes.`);
  return list.map((entry, i) => {
    const at = `Optional note ${i + 1}`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`${at} is not a note.`);
    const o = entry as Record<string, unknown>;
    if (!isWhole(o.bar) || o.bar < 1) throw new Error(`${at}: "bar" has to be a bar number, from 1.`);
    if (typeof o.beat !== "number" || !Number.isFinite(o.beat) || o.beat < 1) {
      throw new Error(`${at}: "beat" has to be where in the bar it starts, from 1, like 1.75.`);
    }
    if (!isWhole(o.pitch) || o.pitch < 0 || o.pitch > 127) {
      throw new Error(`${at}: "pitch" has to be a MIDI note number, from 0 to 127.`);
    }
    const note: OptionalNote = { bar: o.bar, beat: o.beat, pitch: o.pitch };
    if (o.hand !== undefined) {
      if (o.hand !== "R" && o.hand !== "L") throw new Error(`${at}: "hand" has to be "R" or "L".`);
      note.hand = o.hand;
    }
    return note;
  });
}

// ------------------------------------------------------------ the sections

/**
 * Which notes are an octave doubling, index for index with `notes`: of the
 * notes one hand strikes together, any with another an exact octave — or two,
 * or three — below it. Only the hands in `of` are read.
 *
 * So a montuno's octaves come out as the line under them: G4 and G5 struck
 * together keep G4, and a chord keeps every pitch it holds once. The lower
 * note stays because that is the hand's shape without its fifth finger —
 * adding the octave on top is then the next exercise, not a different one.
 */
export function octaveDoublings(
  notes: readonly NoteEvent[],
  hands: readonly (Hand | undefined)[],
  of: ReadonlySet<Hand>,
): boolean[] {
  const groups = new Map<string, number[]>();
  notes.forEach((n, i) => {
    const h = hands[i];
    if (!h || !of.has(h)) return;
    const key = `${h}:${Math.round(n.time / TOGETHER)}`;
    const at = groups.get(key);
    if (at) at.push(i);
    else groups.set(key, [i]);
  });
  const out = notes.map(() => false);
  for (const members of groups.values()) {
    for (const i of members) {
      const p = notes[i].pitch;
      out[i] = members.some((j) => j !== i && notes[j].pitch < p && (p - notes[j].pitch) % 12 === 0);
    }
  }
  return out;
}

/** "bar 17", "bars 17–24". */
const barsText = (first: number, last: number) => (first === last ? `bar ${first}` : `bars ${first}–${last}`);

/** "Bars 17–24 · left hand · without octaves" — a section's card says what it is. */
function describeSection(
  bars: [number, number] | undefined,
  hand: StepHand | undefined,
  octaves: boolean,
  plain: boolean,
): string {
  const where = bars ? barsText(bars[0], bars[1]) : "the whole song";
  const parts = [where[0].toUpperCase() + where.slice(1)];
  if (hand === "R" || hand === "L") parts.push(HAND_TITLE[hand].toLowerCase());
  if (!octaves) parts.push("without octaves");
  if (plain) parts.push("without optional notes");
  return parts.join(" · ");
}

/**
 * The notes a file lists as optional, as indexes into the source's notes, or
 * an error for an entry the MIDI does not have. An entry is found where a
 * note would be heard: on the file's grid, so a played note a hair off the
 * beat it was aimed at is still the one listed.
 */
function optionalIndexes(
  list: readonly OptionalNote[],
  source: Lesson,
  hands: readonly (Hand | undefined)[],
  at: readonly number[],
  grid: number,
  leadBars: number,
): Set<number> {
  const bpb = source.beatsPerBar;
  const out = new Set<number>();
  list.forEach((o, i) => {
    const which = `Optional note ${i + 1} (bar ${o.bar}, beat ${o.beat}, ${noteName(o.pitch)})`;
    if (o.beat >= bpb + 1) throw new Error(`${which} is past the end of a ${bpb}-beat bar.`);
    const target = snapTo((o.bar - 1 - leadBars) * bpb + (o.beat - 1), grid);
    let found = false;
    source.notes.forEach((n, j) => {
      if (n.pitch !== o.pitch || Math.abs(at[j] - target) > 1e-6) return;
      if (o.hand && hands[j] !== o.hand) return;
      out.add(j);
      found = true;
    });
    if (!found) throw new Error(`${which} is not in the MIDI.`);
  });
  return out;
}

/**
 * The lessons a song file makes, one per section, in its order — or an error
 * that names the section at fault.
 *
 * The MIDI goes through the importer exactly as a clip would, so a section is
 * the notes an imported clip of those bars would have had: the same grid, the
 * same lengths. Each note carries the hand the **whole** file is read as
 * playing it (stated, or `handsOf` over every note), never a reading of the
 * stretch alone — a bar of a part has less to go on than the part. And every
 * section is set in the key the whole file is in, unless the file names one:
 * read off one bar, a Cm bar of a C minor montuno is two flats and its G bar
 * none at all.
 *
 * A note that starts before a section's first bar is not in it, even if it
 * is still sounding; one that runs on past its last bar is cut there by the
 * trainer, as any note is at the end of its pattern. Which bar a note starts
 * in is read on the file's own grid (`gridFor`), the one the trainer will
 * play it on: a played clip's downbeat struck a hair early belongs to the bar
 * it was aimed at, not to the end of the one before. **Every section carries
 * that grid** (`Lesson.grid`) rather than having one found from its own few
 * notes: a played file's eight-bar Section C, read alone, came out as
 * crotchets, and 21 of its 89 notes moved onto the beat.
 */
export function songLessons(file: SongFile, newId: (index: number) => string): SongBuild {
  const buffer = file.midi.buffer.slice(file.midi.byteOffset, file.midi.byteOffset + file.midi.byteLength);
  let source: Lesson;
  let leadBars: number;
  try {
    const built = midiToLesson(parseMidiFile(buffer as ArrayBuffer), file.name);
    source = built.lesson;
    leadBars = built.analysis.leadBars;
  } catch (e) {
    throw new Error(`The song file's MIDI could not be read: ${e instanceof Error ? e.message : String(e)}`);
  }
  const piano = source.instrument === "piano";
  const hands = piano ? handsOf(source.notes) : source.notes.map(() => undefined);
  const key = file.key ?? lessonKey(source);
  const fileBars = leadBars + source.bars;
  const bpb = source.beatsPerBar;
  const grid = gridFor(momentsOf(source.notes));
  const at = source.notes.map((n) => snapTo(n.time, grid));
  const optional = optionalIndexes(file.optional ?? [], source, hands, at, grid, leadBars);

  const lessons = file.sections.map((section, i): Lesson => {
    const name = which(i, section.name);
    // The whole file is the bars it has music in, as an import of it would be.
    const [first, last] = section.bars ?? [leadBars + 1, fileBars];
    if (last > fileBars) {
      throw new Error(`${name} ends at bar ${last}, but the MIDI has ${fileBars} bars.`);
    }
    if (!piano && (section.hand === "R" || section.hand === "L")) {
      throw new Error(`${name} is for one hand, but the MIDI reads as drums, which have none.`);
    }
    const start = (first - 1 - leadBars) * bpb;
    const end = (last - leadBars) * bpb;
    const inside = source.notes
      .map((n, j) => ({ n, j, hand: hands[j], at: at[j] }))
      .filter((x) => x.at >= start && x.at < end);
    if (!inside.length) throw new Error(`${name} has no notes in ${barsText(first, last)}.`);

    // Optional notes out, and the note before each runs on through it.
    const plain = section.optional === false;
    const left = plain ? inside.filter((x) => !optional.has(x.j)) : inside;
    const lengths = new Map<number, number>();
    if (plain) {
      const dropped = inside.filter((x) => optional.has(x.j)).sort((a, b) => a.at - b.at);
      for (const d of dropped) {
        const through = d.n.time + (d.n.duration ?? 0);
        for (const k of left) {
          const length = lengths.get(k.j) ?? k.n.duration;
          if (k.hand !== d.hand || k.at >= d.at || length === undefined) continue;
          if (Math.abs(snapTo(k.n.time + length, grid) - d.at) < 1e-6) lengths.set(k.j, through - k.n.time);
        }
      }
    }

    const played = section.hand === "R" || section.hand === "L" ? [section.hand] : (["R", "L"] as Hand[]);
    const octaves = section.octaves !== false;
    const doubled = octaves
      ? left.map(() => false)
      : octaveDoublings(
          left.map((x) => x.n),
          left.map((x) => x.hand),
          new Set(played),
        );
    const notes: NoteEvent[] = left
      .filter((_, k) => !doubled[k])
      .map(({ n, j, hand }) => {
        const duration = lengths.get(j) ?? n.duration;
        return {
          // Never before the first beat: that downbeat struck a hair early.
          time: Math.max(0, Number((n.time - start).toFixed(4))),
          pitch: n.pitch,
          ...(duration !== undefined ? { duration } : {}),
          ...(hand ? { hand } : {}),
        };
      });
    if (section.hand === "R" || section.hand === "L") {
      if (!notes.some((n) => n.hand === section.hand)) {
        throw new Error(
          `${name} has nothing for the ${HAND_TITLE[section.hand].toLowerCase()} in ${barsText(first, last)}.`,
        );
      }
    }

    const lesson: Lesson = {
      id: newId(i),
      name: `${file.name} · ${section.name}`,
      instrument: source.instrument,
      bpm: Math.round(section.bpm ?? file.bpm ?? source.bpm),
      bars: last - first + 1,
      beatsPerBar: bpb,
      notes,
      source: "midi-import",
      hint: section.hint ?? describeSection(section.bars, section.hand, octaves, left.length < inside.length),
    };
    if (section.repeats !== undefined) lesson.repeats = section.repeats;
    // Put on the grid the whole file is read on, as hands and key are: a bar
    // of a played clip has too few notes to say what grid it is on.
    lesson.grid = grid;
    if (piano) lesson.key = key;
    if (piano && section.hand) lesson.hand = section.hand;
    return lesson;
  });

  const build: SongBuild = { name: file.name, lessons, names: file.sections.map((s) => s.name) };
  if (file.hint) build.hint = file.hint;
  return build;
}
