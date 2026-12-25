import { afterEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { effectScope, ref, type EffectScope } from "vue";
import { useTrainer } from "../src/composables/useTrainer";
import { useLessons } from "../src/stores/lessons";
import { AudioEngine } from "../src/engine/audio";
import { START_DELAY } from "../src/engine/transport";
import type { LinkState } from "../src/engine/types";

/**
 * The trainer's own follower, `followLink`, driven as Rust drives it.
 *
 * `link-sync.test.ts` pins the arithmetic of following a session on a copy
 * of the decision with the Vue parts taken out, and so it passes whatever
 * the trainer's follower does. Here the trainer itself is handed snapshots,
 * and what it did with them is read off where a strike has to land to be on
 * the beat.
 */
vi.mock("vue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("vue")>()),
  onMounted: (start: () => void) => start(),
  onUnmounted: vi.fn(),
}));

describe("the trainer following a Link session", () => {
  let session: EffectScope;
  afterEach(() => {
    session.stop();
    vi.unstubAllGlobals();
  });

  function start() {
    session = effectScope();
    let frame!: FrameRequestCallback;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frame = cb;
      return 1;
    });
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }), setTimeout: () => 1 });
    setActivePinia(createPinia());
    const lessons = useLessons();
    lessons.selectId(lessons.lessons.find((l) => l.name === "First Chords")!.id);
    const lesson = lessons.current;
    // Not 0: a grid's age is read on this clock, and at 0 nothing ever ages.
    let now = 10;
    const audio = new AudioEngine();
    vi.spyOn(audio, "now", "get").mockImplementation(() => now);
    const trainer = session.run(() => useTrainer(audio, ref(null)))!;
    const spb = 60 / lesson.bpm;
    const bar = lesson.beatsPerBar * spb;
    /** A snapshot of a session with `others` in it, sampled this instant. */
    const snapshot = (phase: number, tempo = lesson.bpm): LinkState => ({
      enabled: true,
      available: true,
      tempo,
      phase,
      peers: 1,
      clockMicros: now * 1e6,
    });
    return {
      trainer,
      lesson,
      spb,
      bar,
      snapshot,
      tick(seconds: number) {
        now = seconds;
        frame(seconds * 1000);
      },
      /** Where beat 0 falls with nothing to follow, for a Start at `at`. */
      unpinned: (at: number) => at + START_DELAY + bar,
      /** The first strike of the lesson, at `beat0`. */
      first() {
        const o = trainer.onsets.value[0];
        return { lane: o.lanes[0], after: o.beat * spb };
      },
    };
  }

  it("starts the run on the session's bar line, not a bar after the press", () => {
    const t = start();
    // The session is a beat and a half into its bar when Start is pressed.
    t.trainer.followLink(t.snapshot(1.5));
    t.trainer.play();
    t.tick(10);
    const origin = 10 - 1.5 * t.spb;
    const beat0 = origin + Math.ceil((t.unpinned(10) - origin) / t.bar) * t.bar;
    // Far enough from where an unpinned run would start to tell them apart.
    expect(beat0 - t.unpinned(10)).toBeGreaterThan(0.5);
    const { lane, after } = t.first();
    expect(t.trainer.strike(lane, beat0 + after)).toBe("perfect");
  });

  it("lets go of the session's grid when Link is left", () => {
    const t = start();
    t.trainer.followLink(t.snapshot(1.5));
    t.trainer.followLink({ ...t.snapshot(0), enabled: false, tempo: 0, peers: 0, clockMicros: 0 });
    t.trainer.play();
    t.tick(10);
    const { lane, after } = t.first();
    expect(t.trainer.strike(lane, t.unpinned(10) + after)).toBe("perfect");
    // And a leave is not a tempo of zero to follow.
    expect(t.trainer.bpm.value).toBe(t.lesson.bpm);
  });

  it("takes the session's tempo, parked", () => {
    const t = start();
    t.trainer.followLink(t.snapshot(0, t.lesson.bpm + 12));
    expect(t.trainer.bpm.value).toBe(t.lesson.bpm + 12);
  });

  it("pulls a run that is off the session's beat onto it, and the notes with it", () => {
    const t = start();
    t.trainer.play();
    t.tick(10);
    const beat0 = t.unpinned(10);
    // Two beats in by our count; the session says it is a quarter beat further.
    t.tick(beat0 + 2 * t.spb);
    t.trainer.followLink(t.snapshot(2.25));
    const moved = beat0 - 0.25 * t.spb;
    const next = t.trainer.onsets.value.find((o) => o.beat >= 3)!;
    // Graded where the session's beat is. Left where it was, this strike is
    // a quarter of a beat early and no better than a loose one.
    expect(t.trainer.strike(next.lanes[0], moved + next.beat * t.spb)).toBe("perfect");
  });
});
