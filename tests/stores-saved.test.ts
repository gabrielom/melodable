import { describe, it, expect, beforeEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { nextTick } from "vue";

/**
 * What the stores save once the Tauri store has answered, and what they take
 * from it.
 *
 * `courses-store.test.ts` holds the gap before it answers. This is the rest:
 * the plain saves, that each store runs what it reads through its checker
 * (the checkers themselves are tested as pure functions elsewhere), and that
 * no value in the file can leave a store unloaded. Before these, a build
 * whose settings, imports and edits were never saved passed every test.
 */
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
import { useHistory, MAX_ATTEMPTS } from "../src/stores/history";
import { useChords } from "../src/stores/chords";
import { useSettings } from "../src/stores/settings";
import { BUILTIN_SONGS } from "../src/data/songs";
import { BUILTIN_LESSONS } from "../src/data/lessons";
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
/** The store has answered and the launch's own writes are behind us. */
async function loaded(): Promise<void> {
  for (let i = 0; i < 4; i++) await settle();
  await nextTick();
  store.writes.length = 0;
}
const clip = (id: string): Lesson => ({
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
});
const PRACTICE = BUILTIN_SONGS[0].course;

beforeEach(() => {
  store.saved.clear();
  store.writes.length = 0;
  store.held = null;
  setActivePinia(createPinia());
});

describe("what is saved once the store has answered", () => {
  it("a setting changed, on a first launch", async () => {
    const s = useSettings();
    await loaded();
    expect(s.hydrated).toBe(true);
    s.volGuide = 0.4;
    s.pageSpacing = "printed";
    s.midiDevice = null;
    await nextTick();
    await settle();
    expect(store.saved.get("settings")).toMatchObject({ volGuide: 0.4, pageSpacing: "printed", midiDevice: null });
  });

  it("a clip imported, and that it is the lesson the player is on", async () => {
    const lessons = useLessons();
    await loaded();
    lessons.addLesson(clip("a"));
    await settle();
    expect((store.saved.get("importedLessons") as Lesson[]).map((l) => l.id)).toEqual(["a"]);
    expect(store.saved.get("lastLessonId")).toBe("a");
  });

  it("an imported clip edited, in one write", async () => {
    store.saved.set("importedLessons", [clip("a")]);
    const lessons = useLessons();
    await loaded();
    lessons.editLesson("a", { name: "Renamed", bpm: 77, key: -3 });
    await settle();
    expect((store.saved.get("importedLessons") as Lesson[])[0]).toMatchObject({
      id: "a",
      name: "Renamed",
      bpm: 77,
      key: -3,
    });
    expect(store.writes).toEqual(["importedLessons"]);
  });

  it("the lesson the library advanced to", async () => {
    const lessons = useLessons();
    await loaded();
    lessons.advance();
    await settle();
    expect(store.saved.get("lastLessonId")).toBe(BUILTIN_LESSONS[1].id);
  });

  it("no more runs than are drawn", async () => {
    store.saved.set("history", { x: Array.from({ length: MAX_ATTEMPTS }, () => 0.5) });
    const history = useHistory();
    history.record("x", 0.9); // before the store answers
    await loaded();
    expect(history.attempts("x").length).toBe(MAX_ATTEMPTS);
    history.record("x", 1);
    expect(history.attempts("x").length).toBe(MAX_ATTEMPTS);
    expect(history.attempts("x").slice(-2)).toEqual([0.9, 1]);
  });

  it("a song's edit as the app sends it, both fields named and one of them undefined", async () => {
    store.saved.set("builtinSongEdits", { [PRACTICE.id]: { name: "Mine", hint: "My words" } });
    let songs = useCourses();
    await settle();
    songs.editCourse(PRACTICE.id, { name: "Mine 2", hint: undefined });
    await settle();
    expect(store.saved.get("builtinSongEdits")).toEqual({ [PRACTICE.id]: { name: "Mine 2", hint: "My words" } });
    setActivePinia(createPinia());
    songs = useCourses();
    await settle();
    expect(songs.courses[0]).toMatchObject({ name: "Mine 2", hint: "My words" });
  });
});

describe("each store checks what it reads", () => {
  it("history, chords, imports, built-in edits, progress and song edits", async () => {
    store.saved.set("history", { x: [0.5, "bad", null, 7], y: "bad" });
    store.saved.set("chordOverrides", { x: { 0: 9, 1: 3 }, y: [1] });
    store.saved.set("importedLessons", [clip("ok"), { id: "bad" }, { ...clip("nonotes"), notes: [] }]);
    store.saved.set("builtinEdits", { [BUILTIN_LESSONS[0].id]: { bpm: "fast", name: 5, key: 99, hint: "kept" } });
    store.saved.set("courseProgress", { [PRACTICE.id]: { a: 0.9, b: "x", c: 7 }, bad: null });
    store.saved.set("builtinSongEdits", { [PRACTICE.id]: { name: 5, hint: "H" } });
    const lessons = useLessons();
    const history = useHistory();
    const chords = useChords();
    const songs = useCourses();
    await loaded();
    expect(history.byLesson).toEqual({ x: [0.5] });
    expect(chords.byLesson).toEqual({ x: { 1: 3 } });
    expect(lessons.lessons.filter((l) => l.source === "midi-import").map((l) => l.id)).toEqual(["ok"]);
    expect(lessons.lessons[0]).toMatchObject({
      bpm: BUILTIN_LESSONS[0].bpm,
      name: BUILTIN_LESSONS[0].name,
      hint: "kept",
    });
    expect(songs.progress).toEqual({ [PRACTICE.id]: { a: 0.9 } });
    expect(songs.courses[0]).toMatchObject({ name: PRACTICE.name, hint: "H" });
    // And what is written back afterwards is the checked value, not the raw one.
    lessons.editLesson(BUILTIN_LESSONS[0].id, { hint: "again" });
    songs.editCourse(PRACTICE.id, { hint: "H2" });
    await settle();
    expect(store.saved.get("builtinEdits")).toEqual({ [BUILTIN_LESSONS[0].id]: { hint: "again" } });
    expect(store.saved.get("builtinSongEdits")).toEqual({ [PRACTICE.id]: { hint: "H2" } });
  });

  it("settings take only the words each one can be", async () => {
    store.saved.set("settings", {
      theme: "blue",
      volNotes: 7,
      volGuide: -3,
      volMetronome: "x",
      soundOutput: "x",
      monitorOpen: "yes",
      padLayout: "1x8",
      laneOrientation: "diag",
      laneMode: "cube",
      pageSpacing: "wide",
      colourMode: "rainbow",
      noteLabel: "x",
      keyOverride: 99,
      latencyMs: 1e9,
      midiDevice: 42,
    });
    const s = useSettings();
    const theme = s.theme;
    await settle();
    expect({ ...s.$state }).toMatchObject({
      theme,
      volNotes: 1,
      volGuide: 0,
      volMetronome: 0.9,
      soundOutput: "internal",
      monitorOpen: false,
      padLayout: "4x4",
      laneOrientation: "horizontal",
      laneMode: "roll",
      pageSpacing: "time",
      colourMode: "all",
      noteLabel: "note",
      keyOverride: null,
      latencyMs: 250,
    });
    expect(s.midiDevice).toBeUndefined();
  });

  it("settings keep a page set as printed, a remembered device and a Disconnect, and bring an old colour name forward", async () => {
    store.saved.set("settings", {
      colourMode: "targets",
      laneMode: "page",
      pageSpacing: "printed",
      midiDevice: "K",
      keyOverride: -3,
      theme: "light",
    });
    let s = useSettings();
    await settle();
    expect([s.colourMode, s.laneMode, s.pageSpacing, s.midiDevice, s.keyOverride, s.theme]).toEqual([
      "results",
      "page",
      "printed",
      "K",
      -3,
      "light",
    ]);
    store.saved.set("settings", { midiDevice: null });
    setActivePinia(createPinia());
    s = useSettings();
    await settle();
    expect(s.midiDevice).toBeNull();
  });
});

describe("before the store has answered", () => {
  it("history: a deleted clip's runs are dropped, and nothing is written meanwhile", async () => {
    store.saved.set("history", { gone: [0.5], "gone#R": [0.7], kept: [0.9] });
    hold();
    const history = useHistory();
    history.record("gone", 0.4);
    history.forget("gone");
    await settle();
    expect(store.writes).toEqual([]);
    await answer();
    // Its saved runs do not come back with the store's answer.
    expect(history.byLesson).toEqual({ kept: [0.9] });
    expect(store.saved.get("history")).toEqual({ kept: [0.9] });
  });

  it("settings: one moved and moved back to where it starts is still the player's word", async () => {
    store.saved.set("settings", { volGuide: 0.6, theme: "light" });
    hold();
    const s = useSettings();
    const start = s.volGuide;
    s.volGuide = 0.3;
    s.volGuide = start;
    await answer();
    expect(s.volGuide).toBe(start);
    // What nobody touched is the saved value still.
    expect(s.theme).toBe("light");
    expect(store.saved.get("settings")).toMatchObject({ volGuide: start, theme: "light" });
  });
});

describe("no store is left unloaded by what the file holds", () => {
  const junk: unknown[] = [
    null,
    0,
    7,
    "x",
    true,
    [],
    [null],
    [1, "x", {}],
    {},
    { a: null },
    { a: 1 },
    { a: "x" },
    { a: [] },
    { a: [null, "x", 2] },
    { a: {} },
    { a: { b: null, 0: "x", 1: 99 } },
    { [BUILTIN_LESSONS[0].id]: { bpm: "fast", key: 99, name: 5, hint: [] } },
    { [BUILTIN_LESSONS[0].id]: [1, 2] },
    { [PRACTICE.id]: { name: 5, hint: {} } },
    { [PRACTICE.id]: { [PRACTICE.lessonIds[0]]: "x", x: 2, y: -1, z: 0.5 } },
    [
      {
        id: "i1",
        name: "n",
        instrument: "piano",
        bpm: 90,
        bars: 1,
        beatsPerBar: 4,
        notes: [{ time: 0, pitch: 60, hand: 5 }],
        source: 3,
        hint: 9,
        key: "c",
        repeats: "many",
      },
    ],
  ];
  const keys = [
    "importedLessons",
    "lastLessonId",
    "builtinEdits",
    "history",
    "chordOverrides",
    "courseProgress",
    "builtinSongEdits",
    "settings",
    "courses",
  ];

  it("every key, every kind of junk: each store loads, and saves again afterwards", async () => {
    // A rejection nobody handles fails the run by itself, so only what goes
    // wrong quietly is collected here.
    const bad: string[] = [];
    for (const key of keys) {
      for (const j of junk) {
        store.saved.clear();
        store.saved.set(key, j);
        setActivePinia(createPinia());
        const lessons = useLessons();
        const songs = useCourses();
        const history = useHistory();
        const chords = useChords();
        const settings = useSettings();
        for (let i = 0; i < 4; i++) await settle();
        await nextTick();
        const tag = `${key}=${JSON.stringify(j)}`;
        if (!lessons.hydrated) bad.push(`lessons not loaded: ${tag}`);
        if (!settings.hydrated) bad.push(`settings not loaded: ${tag}`);
        store.writes.length = 0;
        try {
          history.record("p", 0.5);
          chords.setOverride("p", 0, 3);
          songs.record(PRACTICE.id, PRACTICE.lessonIds[0], 1, 200, 100);
          songs.editCourse(PRACTICE.id, { name: "Z" });
          lessons.editLesson(BUILTIN_LESSONS[1].id, { bpm: 99 });
          lessons.selectIndex(2);
          if (!lessons.lessons.every((l) => Array.isArray(l.notes) && l.notes.length > 0)) {
            bad.push(`a lesson without notes: ${tag}`);
          }
          if (typeof lessons.current?.id !== "string") bad.push(`no current lesson: ${tag}`);
        } catch (e) {
          bad.push(`threw for ${tag}: ${String(e)}`);
        }
        await settle();
        for (const k of ["history", "chordOverrides", "courseProgress", "builtinSongEdits", "builtinEdits", "lastLessonId"]) {
          if (!store.writes.includes(k)) bad.push(`${k} not saved after loading: ${tag}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
