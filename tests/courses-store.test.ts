import { describe, it, expect, beforeEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";

// The Tauri store, as a map that outlives a launch: what one launch writes,
// the next reads back. Values go through JSON, as the store's file does.
// Its answer can be held back (`hold`), as the real one's is for the first
// moments of a launch, and every write is logged by its key.
const store = vi.hoisted(() => ({
  saved: new Map<string, unknown>(),
  writes: [] as string[],
  held: null as Promise<void> | null,
  answer: () => {},
}));
vi.mock("../src/stores/persist", () => ({
  persistGet: async (key: string) => {
    if (store.held) await store.held;
    const v = store.saved.get(key);
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  },
  persistSet: async (key: string, value: unknown) => {
    store.writes.push(key);
    store.saved.set(key, JSON.parse(JSON.stringify(value)));
  },
}));

import { useCourses } from "../src/stores/courses";
import { useLessons } from "../src/stores/lessons";
import { useHistory } from "../src/stores/history";
import { useChords } from "../src/stores/chords";
import { useSettings } from "../src/stores/settings";
import { BUILTIN_SONGS } from "../src/data/songs";
import { stepKey } from "../src/engine/course";
import type { Lesson } from "../src/engine/types";

const settle = () => new Promise((r) => setTimeout(r, 0));

/** The store does not answer until `answer()`. */
function hold(): void {
  store.held = new Promise<void>((r) => (store.answer = r));
}
/** It answers, and what was owed to it is written. */
async function answer(): Promise<void> {
  store.answer();
  store.held = null;
  for (let i = 0; i < 3; i++) await settle();
}

/** An imported clip. */
function clip(id: string): Lesson {
  return {
    id,
    name: id,
    instrument: "piano",
    source: "midi-import",
    bpm: 90,
    beatsPerBar: 4,
    bars: 1,
    notes: [
      { time: 0, pitch: 60 },
      { time: 1, pitch: 64 },
    ],
  };
}
/** One with a hand each, far apart and struck together: learned R, L, then both. */
function twoHandClip(id: string): Lesson {
  const notes = [0, 1, 2, 3].flatMap((time) =>
    [36, 72, 76, 79].map((pitch) => ({ time, pitch, duration: 1 })),
  );
  return { ...clip(id), notes };
}
const importsOf = (lessons: readonly Lesson[]) =>
  lessons.filter((l) => l.source === "midi-import").map((l) => l.id);

/** A launch of the app: fresh stores, read back from what was saved. */
async function launch() {
  setActivePinia(createPinia());
  const lessons = useLessons();
  const courses = useCourses();
  for (let i = 0; i < 10 && !lessons.hydrated; i++) await settle();
  await settle();
  await settle();
  return courses;
}

const PRACTICE = BUILTIN_SONGS[0].course;
const BUILTIN_IDS = BUILTIN_SONGS.map((s) => s.course.id);

describe("the songs store and the built-in songs", () => {
  beforeEach(() => {
    store.saved.clear();
    store.held = null;
  });

  it("has the built-in songs from the start, so their steps are never cards of their own", () => {
    setActivePinia(createPinia());
    const courses = useCourses();
    expect(courses.courses.map((c) => c.id)).toEqual(BUILTIN_IDS);
    const members = courses.members();
    for (const s of BUILTIN_SONGS) for (const l of s.lessons) expect(members.has(l.id)).toBe(true);
  });

  it("keeps a built-in song's new name apart, and lays it over the song on the next launch", async () => {
    let courses = await launch();
    courses.editCourse(PRACTICE.id, { name: "El Día, mine", hint: "Mine" });
    expect(courses.courses[0]).toMatchObject({ id: PRACTICE.id, name: "El Día, mine", hint: "Mine" });
    await settle();
    expect(store.saved.get("builtinSongEdits")).toEqual({ [PRACTICE.id]: { name: "El Día, mine", hint: "Mine" } });
    expect(store.saved.has("courses")).toBe(false);

    courses = await launch();
    expect(courses.courses[0]).toMatchObject({ id: PRACTICE.id, name: "El Día, mine", hint: "Mine" });
    expect(courses.courses[0].lessonIds).toEqual(PRACTICE.lessonIds);
    // A later edit of one field keeps the other.
    courses.editCourse(PRACTICE.id, { hint: "Mine, again" });
    await settle();
    courses = await launch();
    expect(courses.courses[0]).toMatchObject({ name: "El Día, mine", hint: "Mine, again" });
  });

  it("reads no song an older build combined in edit mode: its lessons are cards again", async () => {
    // Songs were combined by hand until 23 Dec 2026, and stored under `courses`.
    const mine = { id: "course-1", name: "Mine", lessonIds: ["builtin-backbeat", "builtin-tom-fill"] };
    const impostor = { id: BUILTIN_IDS[1], name: "Impostor", lessonIds: ["builtin-four-on-the-floor", "builtin-off-beat-hats"] };
    store.saved.set("courses", [mine, impostor]);
    const courses = await launch();
    expect(courses.courses.map((c) => [c.id, c.name, c.lessonIds.length])).toEqual([
      [BUILTIN_IDS[0], PRACTICE.name, 19],
      [BUILTIN_IDS[1], BUILTIN_SONGS[1].course.name, 19],
    ]);
    const members = courses.members();
    for (const id of [...mine.lessonIds, ...impostor.lessonIds]) expect(members.has(id)).toBe(false);
    expect(courses.courseOf("builtin-backbeat")).toBeNull();
  });

  it("deletes nothing such a song kept: the key and its progress stay in the store, unread", async () => {
    const mine = { id: "course-1", name: "Mine", lessonIds: ["builtin-backbeat", "builtin-tom-fill"] };
    store.saved.set("courses", [mine]);
    store.saved.set("courseProgress", { "course-1": { "builtin-backbeat": 0.9 } });
    const courses = await launch();
    courses.editCourse(PRACTICE.id, { name: "El Día, mine" });
    courses.record(PRACTICE.id, PRACTICE.lessonIds[0], 0.95, 200, 200);
    await settle();
    expect(store.saved.get("courses")).toEqual([mine]);
    expect(store.saved.get("courseProgress")).toEqual({
      "course-1": { "builtin-backbeat": 0.9 },
      [PRACTICE.id]: { [PRACTICE.lessonIds[0]]: 0.95 },
    });
  });

  it("keeps a key set on a built-in song's sections, as for any built-in lesson", async () => {
    // Edit mode sets a song's key on every section (App's editSong).
    let courses = await launch();
    let lessons = useLessons();
    for (const id of PRACTICE.lessonIds) lessons.editLesson(id, { key: 2 });
    await settle();
    expect(Object.keys(store.saved.get("builtinEdits") as object)).toEqual(PRACTICE.lessonIds);
    expect(store.saved.has("importedLessons")).toBe(false);
    courses = await launch();
    lessons = useLessons();
    const keys = courses.courses[0].lessonIds.map((id) => lessons.lessons.find((l) => l.id === id)?.key);
    expect(new Set(keys)).toEqual(new Set([2]));
  });

  // A song's card had a tempo field until 25 Dec 2026, and it set all nineteen
  // steps to one tempo, over a file that climbs from 80 to 198. With the field
  // gone, nothing on screen could take back what an older build had saved.
  it("plays every section at its song file's tempo, whatever an older build saved for the song", async () => {
    const plain = "builtin-backbeat";
    store.saved.set("builtinEdits", {
      ...Object.fromEntries(PRACTICE.lessonIds.map((id) => [id, { bpm: 150, key: 2 }])),
      [plain]: { bpm: 71 },
    });
    await launch();
    let lessons = useLessons();
    const file = BUILTIN_SONGS[0].lessons.map((l) => l.bpm);
    const bpms = () => PRACTICE.lessonIds.map((id) => lessons.byId(id)?.bpm);
    expect([Math.min(...file), Math.max(...file)]).toEqual([80, 198]);
    expect(bpms()).toEqual(file);
    // The rest of what was saved stands, and a lesson of its own keeps its tempo.
    expect(PRACTICE.lessonIds.every((id) => lessons.byId(id)?.key === 2)).toBe(true);
    expect(lessons.byId(plain)?.bpm).toBe(71);
    // Nor can one be set now, and the saved one is gone with the next edit.
    lessons.editLessons(PRACTICE.lessonIds, { bpm: 150, key: 1 });
    expect(bpms()).toEqual(file);
    await settle();
    expect(Object.values(store.saved.get("builtinEdits") as object).filter((e) => "bpm" in e)).toEqual([{ bpm: 71 }]);
    await launch();
    lessons = useLessons();
    expect(bpms()).toEqual(file);
  });

  it("keeps a built-in song's progress like any song's", async () => {
    let courses = await launch();
    const key = stepKey(PRACTICE.lessonIds[0], "L");
    courses.record(PRACTICE.id, key, 0.9, 80, 80);
    await settle();
    courses = await launch();
    expect(courses.progressOf(PRACTICE.id)).toEqual({ [key]: 0.9 });
  });
});

describe("edits and attempts during startup", () => {
  beforeEach(() => {
    store.saved.clear();
    store.writes.length = 0;
    store.held = null;
    setActivePinia(createPinia());
  });

  it("merges early song edits with the saved fields, and a step's best only goes up", async () => {
    const id = PRACTICE.id;
    const [a, b] = PRACTICE.lessonIds;
    store.saved.set("courseProgress", { [id]: { [a]: 0.98, [b]: 0.7 } });
    store.saved.set("builtinSongEdits", { [id]: { name: "My song" } });
    const songs = useCourses();
    songs.editCourse(id, { hint: "New" });
    songs.record(id, a, 0.81, 120, 120);
    songs.record(id, b, 0.9, 120, 120);
    await settle();
    expect(songs.courses[0]).toMatchObject({ name: "My song", hint: "New" });
    // The saved best outlives a weaker early run, and a stronger one raises it.
    expect(store.saved.get("courseProgress")).toEqual({ [id]: { [a]: 0.98, [b]: 0.9 } });
    expect(store.saved.get("builtinSongEdits")).toEqual({ [id]: { name: "My song", hint: "New" } });
  });

  it("keeps an explicit selection and merges fields in the same early edit", async () => {
    const id = PRACTICE.lessonIds[0];
    store.saved.set("lastLessonId", "builtin-backbeat");
    store.saved.set("builtinEdits", { [id]: { name: "Earlier name" } });
    const lessons = useLessons();
    lessons.selectId(id);
    lessons.editLesson(id, { hint: "Slowly" });
    await settle();
    expect(lessons.current).toMatchObject({ id, name: "Earlier name", hint: "Slowly" });
    expect(store.saved.get("lastLessonId")).toBe(id);
    expect(store.saved.get("builtinEdits")).toEqual({ [id]: { name: "Earlier name", hint: "Slowly" } });
  });

  it("puts a clip imported early after the saved ones, on it, and saves both", async () => {
    store.saved.set("importedLessons", [clip("saved")]);
    store.saved.set("lastLessonId", "saved");
    hold();
    const lessons = useLessons();
    lessons.addLesson(clip("early"));
    await answer();
    expect(importsOf(lessons.lessons)).toEqual(["saved", "early"]);
    expect(lessons.current.id).toBe("early");
    expect(importsOf(store.saved.get("importedLessons") as Lesson[])).toEqual(["saved", "early"]);
    expect(store.saved.get("lastLessonId")).toBe("early");
  });

  it("keeps the hand chosen early for a clip imported early", async () => {
    hold();
    const lessons = useLessons();
    lessons.addLesson(twoHandClip("early"));
    expect(lessons.stepHandsOf("early")).toEqual(["R", "L", "BOTH"]);
    lessons.selectId("early", "R");
    await answer();
    expect([lessons.current.id, lessons.hand]).toEqual(["early", "R"]);
  });

  it("saves an entire song's key in one call and reloads every section", async () => {
    const lessons = useLessons();
    await settle();
    store.writes.length = 0;
    lessons.editLessons(PRACTICE.lessonIds, { key: 4 });
    expect(store.writes).toEqual(["builtinEdits"]);
    await launch();
    expect(PRACTICE.lessonIds.every((id) => useLessons().byId(id)?.key === 4)).toBe(true);
  });

  it("keeps an early run and a cleared chord across a second launch", async () => {
    store.saved.set("history", { x: [0.82], y: [0.6] });
    store.saved.set("chordOverrides", { x: { 0: 1, 1: 2 } });
    useHistory().record("x", 0.4);
    useChords().setOverride("x", 0, null);
    await settle();
    setActivePinia(createPinia());
    const chords = useChords();
    const history = useHistory();
    await settle();
    expect(history.byLesson).toEqual({ x: [0.82, 0.4], y: [0.6] });
    expect(chords.forLesson("x")).toEqual({ 1: 2 });
  });

  it("drops a deleted clip's chords even when asked before the store answered", async () => {
    store.saved.set("chordOverrides", { gone: { 0: 4 }, kept: { 1: 5 } });
    const chords = useChords();
    chords.forget("gone");
    await settle();
    expect(chords.byLesson).toEqual({ kept: { 1: 5 } });
    expect(store.saved.get("chordOverrides")).toEqual({ kept: { 1: 5 } });
  });

  it("restores other settings without overwriting the player's early choice", async () => {
    store.saved.set("settings", { volNotes: 0.25, volGuide: 0.2, sheetInk: "mono" });
    const settings = useSettings();
    settings.volGuide = 0.75;
    await settle();
    expect(store.saved.get("settings")).toMatchObject({ volNotes: 0.25, volGuide: 0.75, colourMode: "mono" });
  });

  it("saves a setting changed early on a first launch, with nothing saved to lay it over", async () => {
    hold();
    const settings = useSettings();
    settings.volGuide = 0.75;
    settings.theme = "light";
    await answer();
    expect(store.saved.get("settings")).toMatchObject({ volGuide: 0.75, theme: "light" });
    setActivePinia(createPinia());
    const next = useSettings();
    await settle();
    expect([next.volGuide, next.theme]).toEqual([0.75, "light"]);
  });
});

// Written at once, a change made in the first moments of a launch went over
// a saved value nobody had read yet: a run finished then left a history of
// that one run.
describe("nothing is written until the store has answered", () => {
  beforeEach(() => {
    store.saved.clear();
    store.writes.length = 0;
    setActivePinia(createPinia());
    hold();
  });

  it("lessons: a lesson picked, clips imported, edited and deleted", async () => {
    store.saved.set("importedLessons", [clip("saved")]);
    const lessons = useLessons();
    lessons.selectIndex(1);
    lessons.addLesson(clip("early"));
    lessons.addLesson(clip("gone"));
    lessons.editLesson("early", { bpm: 100 });
    lessons.editLesson(lessons.lessons[0].id, { bpm: 100 });
    lessons.removeLesson("gone");
    await settle();
    expect(store.writes).toEqual([]);
    await answer();
    // And then what was done is: the clip deleted early is in neither list.
    expect(importsOf(lessons.lessons)).toEqual(["saved", "early"]);
    expect(importsOf(store.saved.get("importedLessons") as Lesson[])).toEqual(["saved", "early"]);
    expect(lessons.byId("early")?.bpm).toBe(100);
  });

  it("history: a run finished", async () => {
    store.saved.set("history", { x: [0.8] });
    const history = useHistory();
    history.record("x", 0.4);
    history.record("y", 0.5);
    await settle();
    expect(store.writes).toEqual([]);
    await answer();
    expect(store.saved.get("history")).toEqual({ x: [0.8, 0.4], y: [0.5] });
  });

  it("chords: a bar named, a clip's chords dropped", async () => {
    store.saved.set("chordOverrides", { x: { 0: 1 }, gone: { 0: 4 } });
    const chords = useChords();
    chords.setOverride("x", 1, 2);
    chords.forget("gone");
    await settle();
    expect(store.writes).toEqual([]);
    await answer();
    expect(store.saved.get("chordOverrides")).toEqual({ x: { 0: 1, 1: 2 } });
  });

  it("songs: a song renamed, a step passed", async () => {
    const songs = useCourses();
    songs.editCourse(PRACTICE.id, { hint: "New" });
    songs.record(PRACTICE.id, PRACTICE.lessonIds[0], 0.9, 120, 120);
    await settle();
    expect(store.writes).toEqual([]);
    await answer();
    expect(store.saved.get("courseProgress")).toEqual({ [PRACTICE.id]: { [PRACTICE.lessonIds[0]]: 0.9 } });
    expect(store.saved.get("builtinSongEdits")).toEqual({ [PRACTICE.id]: { hint: "New" } });
  });

  it("settings: a fader moved", async () => {
    store.saved.set("settings", { volNotes: 0.25 });
    const settings = useSettings();
    settings.volGuide = 0.75;
    await settle();
    expect(store.writes).toEqual([]);
    await answer();
    expect(store.saved.get("settings")).toMatchObject({ volNotes: 0.25, volGuide: 0.75 });
  });
});
