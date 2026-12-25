import { describe, it, expect, beforeEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { nextTick } from "vue";

/**
 * `AUTO` on a built-in hands the key back to what the code gave it.
 *
 * A song file states its key and every section carries it, because a section
 * read alone is a few bars of one chord: El Día de Mi Suerte's G exercises
 * have no flat in them. `AUTO` on the song's card used to delete that key
 * from all nineteen sections, and eleven of them changed signature.
 */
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

import { useLessons } from "../src/stores/lessons";
import { BUILTIN_SONGS } from "../src/data/songs";
import { BUILTIN_LESSONS } from "../src/data/lessons";
import { authoredKey, derivedKey, lessonKey, mergeBuiltinEdit } from "../src/engine/lesson-edit";

const settle = () => new Promise((r) => setTimeout(r, 0));
async function loaded() {
  for (let i = 0; i < 4; i++) await settle();
  await nextTick();
}

const SONG = BUILTIN_SONGS[0];
const IDS = SONG.course.lessonIds;
const FILE_KEY = lessonKey(SONG.lessons[0]);
const PLAIN = BUILTIN_LESSONS.find((l) => l.instrument === "piano")!;

beforeEach(() => {
  store.saved.clear();
  setActivePinia(createPinia());
});

describe("AUTO on a built-in", () => {
  it("the song's sections would not all read as the file's key by themselves", () => {
    // What the fix is for: without the file's key some sections read otherwise.
    const alone = SONG.lessons.map((l) => derivedKey(l));
    expect(alone.some((k) => k !== FILE_KEY)).toBe(true);
    expect(SONG.lessons.every((l) => authoredKey(l) === FILE_KEY)).toBe(true);
  });

  it("leaves every section of a song in the file's key", async () => {
    const lessons = useLessons();
    await loaded();
    lessons.editLessons(IDS, { key: null });
    expect(IDS.map((id) => lessonKey(lessons.byId(id)!))).toEqual(IDS.map(() => FILE_KEY));
  });

  it("takes a key set by hand back off, and the file's key is there again", async () => {
    const lessons = useLessons();
    await loaded();
    lessons.editLessons(IDS, { key: 2 });
    expect(IDS.map((id) => lessonKey(lessons.byId(id)!))).toEqual(IDS.map(() => 2));
    lessons.editLessons(IDS, { key: null });
    expect(IDS.map((id) => lessonKey(lessons.byId(id)!))).toEqual(IDS.map(() => FILE_KEY));
    await settle();
    // Nothing of the key is left in what is saved: there is no edit to keep.
    const saved = (store.saved.get("builtinEdits") ?? {}) as Record<string, { key?: unknown }>;
    expect(IDS.every((id) => saved[id] === undefined || !("key" in saved[id]))).toBe(true);
  });

  it("keeps a name and a description set earlier when the key is handed back", async () => {
    const lessons = useLessons();
    await loaded();
    const id = IDS[0];
    lessons.editLesson(id, { name: "Mine", hint: "Slowly", key: 1 });
    lessons.editLesson(id, { key: null });
    expect(lessons.byId(id)).toMatchObject({ name: "Mine", hint: "Slowly", key: FILE_KEY });
  });

  it("reads a null an older build saved as no key edit", async () => {
    store.saved.set("builtinEdits", Object.fromEntries(IDS.map((id) => [id, { key: null, hint: "Slowly" }])));
    const lessons = useLessons();
    await loaded();
    expect(IDS.map((id) => lessonKey(lessons.byId(id)!))).toEqual(IDS.map(() => FILE_KEY));
    expect(IDS.every((id) => lessons.byId(id)!.hint === "Slowly")).toBe(true);
  });

  it("hands a plain built-in back to its notes, as it always did", async () => {
    const lessons = useLessons();
    await loaded();
    lessons.editLesson(PLAIN.id, { key: 3 });
    expect(authoredKey(lessons.byId(PLAIN.id)!)).toBe(3);
    lessons.editLesson(PLAIN.id, { key: null });
    expect(authoredKey(lessons.byId(PLAIN.id)!)).toBeNull();
    expect(lessonKey(lessons.byId(PLAIN.id)!)).toBe(derivedKey(PLAIN));
  });

  it("names what AUTO gives: the file's key for a section, the notes' for the rest", async () => {
    const lessons = useLessons();
    await loaded();
    lessons.editLessons(IDS, { key: 2 });
    lessons.editLesson(PLAIN.id, { key: 3 });
    expect(IDS.map((id) => lessons.autoKeyOf(lessons.byId(id)!))).toEqual(IDS.map(() => FILE_KEY));
    expect(lessons.autoKeyOf(lessons.byId(PLAIN.id)!)).toBe(derivedKey(PLAIN));
  });

  it("an edit made before the store answers is still laid over the code's own lesson", async () => {
    store.saved.set("builtinEdits", { [IDS[0]]: { key: 4 } });
    const lessons = useLessons();
    lessons.editLessons(IDS, { key: null }); // in the gap
    await loaded();
    expect(IDS.map((id) => lessonKey(lessons.byId(id)!))).toEqual(IDS.map(() => FILE_KEY));
  });
});

describe("mergeBuiltinEdit", () => {
  it("does not let a field that says nothing replace one that does", () => {
    expect(mergeBuiltinEdit({ name: "Mine", bpm: 90 }, { name: "  ", bpm: NaN })).toEqual({ name: "Mine", bpm: 90 });
  });
  it("lets a description be emptied", () => {
    expect(mergeBuiltinEdit({ hint: "x" }, { hint: "" })).toEqual({ hint: "" });
  });
});
