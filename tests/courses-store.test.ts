import { describe, it, expect, beforeEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";

// The Tauri store, as a map that outlives a launch: what one launch writes,
// the next reads back. Values go through JSON, as the store's file does.
const store = vi.hoisted(() => ({ saved: new Map<string, unknown>() }));
vi.mock("../src/stores/persist", () => ({
  persistGet: async (key: string) => {
    const v = store.saved.get(key);
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  },
  persistSet: async (key: string, value: unknown) => {
    store.saved.set(key, JSON.parse(JSON.stringify(value)));
  },
}));

import { useCourses } from "../src/stores/courses";
import { useLessons } from "../src/stores/lessons";
import { BUILTIN_SONGS } from "../src/data/songs";
import { stepKey } from "../src/engine/course";

const settle = () => new Promise((r) => setTimeout(r, 0));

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
  });

  it("has the built-in songs from the start, so their steps are never cards of their own", () => {
    setActivePinia(createPinia());
    const courses = useCourses();
    expect(courses.courses.map((c) => c.id)).toEqual(BUILTIN_IDS);
    const members = courses.members();
    for (const s of BUILTIN_SONGS) for (const l of s.lessons) expect(members.has(l.id)).toBe(true);
  });

  it("saves only the songs the player made, and puts them after the built-in ones", async () => {
    let courses = await launch();
    courses.combine("Mine", ["builtin-backbeat", "builtin-tom-fill"]);
    await settle();
    expect(store.saved.get("courses")).toEqual([
      { id: expect.any(String), name: "Mine", lessonIds: ["builtin-backbeat", "builtin-tom-fill"] },
    ]);
    courses = await launch();
    expect(courses.courses.map((c) => c.name)).toEqual([...BUILTIN_SONGS.map((s) => s.course.name), "Mine"]);
  });

  it("keeps a built-in song's new name apart, and lays it over the song on the next launch", async () => {
    let courses = await launch();
    courses.editCourse(PRACTICE.id, { name: "El Día, mine", hint: "Mine" });
    expect(courses.courses[0]).toMatchObject({ id: PRACTICE.id, name: "El Día, mine", hint: "Mine", builtin: true });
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

  it("does not take a built-in song apart", async () => {
    const courses = await launch();
    courses.split(PRACTICE.id);
    expect(courses.courses.map((c) => c.id)).toEqual(BUILTIN_IDS);
    await settle();
    expect(store.saved.has("courses")).toBe(false);
  });

  it("lets no stored song take a built-in song's steps, or its id", async () => {
    store.saved.set("courses", [
      {
        id: "course-1",
        name: "Odd",
        lessonIds: [PRACTICE.lessonIds[0], "builtin-backbeat", "builtin-tom-fill"],
      },
      { id: BUILTIN_IDS[1], name: "Impostor", lessonIds: ["builtin-four-on-the-floor", "builtin-off-beat-hats"] },
    ]);
    const courses = await launch();
    expect(courses.courses.map((c) => [c.id, c.name, c.lessonIds.length])).toEqual([
      [BUILTIN_IDS[0], PRACTICE.name, 19],
      [BUILTIN_IDS[1], BUILTIN_SONGS[1].course.name, 19],
      ["course-1", "Odd", 2],
    ]);
  });

  it("keeps a tempo set on a built-in song's sections, as for any built-in lesson", async () => {
    // Edit mode sets a song's tempo on every section (App's editSong).
    let courses = await launch();
    let lessons = useLessons();
    for (const id of PRACTICE.lessonIds) lessons.editLesson(id, { bpm: 150 });
    await settle();
    expect(Object.keys(store.saved.get("builtinEdits") as object)).toEqual(PRACTICE.lessonIds);
    expect(store.saved.has("importedLessons")).toBe(false);
    courses = await launch();
    lessons = useLessons();
    const bpms = courses.courses[0].lessonIds.map((id) => lessons.lessons.find((l) => l.id === id)?.bpm);
    expect(new Set(bpms)).toEqual(new Set([150]));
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
