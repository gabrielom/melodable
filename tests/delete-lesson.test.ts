import { describe, it, expect, beforeEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";

// The Tauri store, as a map that outlives a launch, values through JSON as
// the store's file keeps them.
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
import { useHistory } from "../src/stores/history";
import { useChords } from "../src/stores/chords";
import { isDeletable, withoutLesson } from "../src/engine/library";
import { isStepKeyOf, stepKey } from "../src/engine/course";
import { BUILTIN_LESSONS } from "../src/data/lessons";
import type { Lesson } from "../src/engine/types";

const settle = () => new Promise((r) => setTimeout(r, 0));

/** An imported clip, as the importer makes one. */
function clip(id: string, name = id): Lesson {
  return {
    id,
    name,
    instrument: "piano",
    source: "midi-import",
    bpm: 90,
    beatsPerBar: 4,
    bars: 1,
    notes: [
      { time: 0, pitch: 60 },
      { time: 1, pitch: 64 },
    ],
  } as Lesson;
}

/** A launch of the app: fresh stores, read back from what was saved. */
async function launch() {
  setActivePinia(createPinia());
  const lessons = useLessons();
  const history = useHistory();
  const chords = useChords();
  for (let i = 0; i < 10 && !lessons.hydrated; i++) await settle();
  await settle();
  return { lessons, history, chords };
}

describe("what can be deleted (16a)", () => {
  const songs = [{ lessonIds: ["import-b", "import-c"] }];

  it("is an imported clip that no song is made of", () => {
    expect(isDeletable(clip("import-a"), songs)).toBe(true);
  });

  it("is never a built-in, which would come back from the code", () => {
    expect(isDeletable(BUILTIN_LESSONS[0], [])).toBe(false);
  });

  it("is not a song's section until the song is split", () => {
    expect(isDeletable(clip("import-b"), songs)).toBe(false);
    expect(isDeletable(clip("import-b"), [])).toBe(true);
  });
});

describe("what goes with a deleted lesson", () => {
  it("is every step key of it, and nothing that only begins the same", () => {
    expect(isStepKeyOf("import-1-2", "import-1-2")).toBe(true);
    expect(isStepKeyOf(stepKey("import-1-2", "R"), "import-1-2")).toBe(true);
    expect(isStepKeyOf(stepKey("import-1-2", "L"), "import-1-2")).toBe(true);
    expect(isStepKeyOf("import-1-23", "import-1-2")).toBe(false);
    expect(isStepKeyOf("import-1-23#R", "import-1-2")).toBe(false);
  });

  it("leaves everyone else's records as they were", () => {
    const kept = withoutLesson(
      { "import-1-2": [0.5], "import-1-2#R": [0.7], "import-1-2#L": [0.6], "import-1-23": [0.9], first: [1] },
      "import-1-2",
    );
    expect(kept).toEqual({ "import-1-23": [0.9], first: [1] });
  });
});

describe("deleting an imported clip", () => {
  beforeEach(() => store.saved.clear());

  it("refuses a built-in lesson", async () => {
    const { lessons } = await launch();
    const before = lessons.lessons.length;
    expect(lessons.removeLesson(BUILTIN_LESSONS[0].id)).toBe(false);
    expect(lessons.lessons.length).toBe(before);
  });

  it("takes it out of the library for good", async () => {
    let { lessons } = await launch();
    lessons.addLesson(clip("import-a"));
    lessons.addLesson(clip("import-b"));
    expect(lessons.removeLesson("import-a")).toBe(true);
    expect(lessons.lessons.some((l) => l.id === "import-a")).toBe(false);
    await settle();
    ({ lessons } = await launch());
    const ids = lessons.lessons.map((l) => l.id);
    expect(ids).not.toContain("import-a");
    expect(ids).toContain("import-b");
  });

  it("keeps the lesson the player is on when another one goes", async () => {
    const { lessons } = await launch();
    lessons.addLesson(clip("import-a"));
    lessons.addLesson(clip("import-b"));
    lessons.addLesson(clip("import-c"));
    lessons.selectId("import-b");
    lessons.removeLesson("import-a"); // before it in the library
    expect(lessons.current.id).toBe("import-b");
    lessons.removeLesson("import-c"); // after it
    expect(lessons.current.id).toBe("import-b");
  });

  it("goes back to the first lesson when the one the player is on goes", async () => {
    let { lessons } = await launch();
    lessons.addLesson(clip("import-a"));
    expect(lessons.current.id).toBe("import-a");
    lessons.removeLesson("import-a");
    expect(lessons.current.id).toBe(BUILTIN_LESSONS[0].id);
    expect(lessons.hand).toBe("BOTH");
    await settle();
    // And the next launch opens there, rather than looking for the clip.
    ({ lessons } = await launch());
    expect(lessons.current.id).toBe(BUILTIN_LESSONS[0].id);
  });

  it("drops its run history, each hand's too, and its named chords", async () => {
    let { history, chords } = await launch();
    history.record("import-a", 0.5);
    history.record(stepKey("import-a", "R"), 0.7);
    history.record("import-ab", 0.9);
    chords.setOverride("import-a", 0, 4);
    chords.setOverride("import-ab", 1, 5);
    history.forget("import-a");
    chords.forget("import-a");
    expect(history.attempts("import-a")).toEqual([]);
    expect(history.attempts(stepKey("import-a", "R"))).toEqual([]);
    expect(history.attempts("import-ab")).toEqual([0.9]);
    expect(chords.forLesson("import-a")).toEqual({});
    expect(chords.forLesson("import-ab")).toEqual({ 1: 5 });
    await settle();
    ({ history, chords } = await launch());
    expect(history.attempts("import-a")).toEqual([]);
    expect(history.attempts("import-ab")).toEqual([0.9]);
    expect(chords.forLesson("import-a")).toEqual({});
  });
});
