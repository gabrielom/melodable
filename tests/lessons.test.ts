import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useLessons } from "../src/stores/lessons";
import { BUILTIN_LESSONS } from "../src/data/lessons";
import { BUILTIN_SONGS } from "../src/data/songs";

/** Everything that ships, in library order: the lessons, then the songs' sections. */
const BUILTIN = [...BUILTIN_LESSONS, ...BUILTIN_SONGS.flatMap((s) => s.lessons)];

describe("lessons store", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it("seeds the builtin progression, then the built-in songs' sections, and starts at the first lesson", () => {
    const s = useLessons();
    expect(s.lessons.map((l) => l.id)).toEqual(BUILTIN.map((l) => l.id));
    expect(s.currentIndex).toBe(0);
    expect(s.current.id).toBe(BUILTIN_LESSONS[0].id);
  });

  it("plays an exercise for one hand with that hand, however it is chosen", () => {
    const s = useLessons();
    const [lh, rh, , both] = BUILTIN_SONGS[0].lessons;
    s.selectId(lh.id);
    expect(s.hand).toBe("L");
    s.selectId(rh.id, "BOTH");
    expect(s.hand).toBe("R");
    s.selectId(both.id);
    expect(s.hand).toBe("BOTH");
  });

  it("selects by index and by id", () => {
    const s = useLessons();
    s.selectIndex(2);
    expect(s.current.id).toBe(BUILTIN_LESSONS[2].id);
    s.selectId(BUILTIN_LESSONS[0].id);
    expect(s.currentIndex).toBe(0);
  });

  it("ignores out-of-range or unknown selection", () => {
    const s = useLessons();
    s.selectIndex(99);
    s.selectIndex(-1);
    s.selectId("does-not-exist");
    expect(s.currentIndex).toBe(0);
  });

  it("advances through the progression, then stops at the last", () => {
    const s = useLessons();
    const n = s.lessons.length;
    for (let i = 1; i < n; i++) {
      expect(s.advance()?.id).toBe(BUILTIN[i].id);
    }
    expect(s.advance()).toBeNull();
    expect(s.currentIndex).toBe(n - 1);
  });

  it("passes over what it is told to skip — a song's steps are reached through the song", () => {
    const s = useLessons();
    const steps = new Set(BUILTIN_SONGS.flatMap((x) => x.lessons.map((l) => l.id)));
    s.selectId(BUILTIN_LESSONS[BUILTIN_LESSONS.length - 1].id);
    expect(s.advance((l) => steps.has(l.id))).toBeNull();
  });
});
