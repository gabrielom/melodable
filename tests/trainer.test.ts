import { afterEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { effectScope, nextTick, ref, type EffectScope } from "vue";
import { useTrainer } from "../src/composables/useTrainer";
import { useLessons } from "../src/stores/lessons";
import { useHistory } from "../src/stores/history";
import { AudioEngine } from "../src/engine/audio";
import { START_DELAY, Transport } from "../src/engine/transport";
import { BUILTIN_SONGS } from "../src/data/songs";

vi.mock("vue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("vue")>()),
  onMounted: (start: () => void) => start(),
  onUnmounted: vi.fn(),
}));

describe("trainer lifecycle", () => {
  let session: EffectScope;
  afterEach(() => {
    session.stop();
    vi.unstubAllGlobals();
  });

  async function start(song = false, name = "First Chords") {
    session = effectScope();
    let frame!: FrameRequestCallback;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frame = cb;
      return 1;
    });
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }), setTimeout: () => 1 });
    setActivePinia(createPinia());
    const lessons = useLessons();
    const id = song ? BUILTIN_SONGS[0].course.lessonIds[0] : lessons.lessons.find((l) => l.name === name)!.id;
    lessons.selectId(id);
    const lesson = lessons.current;
    let now = 0;
    const audio = new AudioEngine();
    vi.spyOn(audio, "now", "get").mockImplementation(() => now);
    const trainer = session.run(() => useTrainer(audio, ref(null)))!;
    const loopBeats = lesson.bars * lesson.beatsPerBar;
    /** One frame, with the audio clock reading `seconds`. */
    const tick = (seconds: number) => {
      now = seconds;
      frame(seconds * 1000);
    };
    /** When a beat of a repeat is due, for a run started with the clock at 0. */
    const due = (repeat: number, beat: number, bpm = lesson.bpm) =>
      START_DELAY + ((lesson.beatsPerBar + repeat * loopBeats + beat) * 60) / bpm;
    return {
      trainer,
      id,
      tick,
      due,
      /** The audio clock goes on with no frame drawn: the window is covered. */
      pass(seconds: number) {
        now = seconds;
      },
      /** Play a run from 0 to its end, every note on its beat, at `bpm`. */
      playClean(bpm = lesson.bpm) {
        const at = (repeat: number, beat: number) => due(repeat, beat, bpm);
        trainer.setBpm(bpm);
        trainer.play();
        for (const n of runNotes(trainer, at)) {
          tick(n.at);
          expect(trainer.strike(n.lane, n.at)).toBe("perfect");
        }
        tick(at(trainer.totalLoops.value, 1));
        expect(trainer.runComplete.value).toBe(true);
      },
    };
  }

  /** A lesson with another after it on home, which a clean run moves on to. */
  const clearable = () => start(false, "Four on the Floor");

  /** Every note of the run, in the order it is due. */
  function runNotes(trainer: ReturnType<typeof useTrainer>, due: (repeat: number, beat: number) => number) {
    const notes: { lane: number; at: number }[] = [];
    for (let repeat = 0; repeat < trainer.totalLoops.value; repeat++) {
      for (const o of trainer.onsets.value) {
        for (const lane of o.lanes) notes.push({ lane, at: due(repeat, o.beat) });
      }
    }
    return notes.sort((a, b) => a.at - b.at);
  }

  it.each([false, true])("dismisses a result on leaving without erasing history (song %s)", async (song) => {
    const { trainer, id, tick } = await start(song);
    trainer.play();
    tick(0);
    tick(110);
    expect(trainer.runComplete.value).toBe(true);
    expect(!!trainer.runResult.value?.step).toBe(song);
    const history = useHistory().byLesson;
    expect(Object.keys(history)).toHaveLength(1);
    trainer.park();
    useLessons().selectId(id);
    expect(trainer.runResult.value).toBeNull();
    expect(trainer.runComplete.value).toBe(false);
    expect(useHistory().byLesson).toEqual(history);
  });

  it.each([true, false])("scores all repeats after a long frame gap (initial frame %s)", async (initial) => {
    const { trainer, tick } = await start();
    trainer.play();
    if (initial) tick(5);
    tick(110);
    const expected = trainer.gradedCount.value * trainer.totalLoops.value;
    expect(trainer.runResult.value?.tally.miss).toBe(expected);
    expect(trainer.runResult.value?.accuracy).toBe(0);
  });

  it("keeps repeated region practice out of history", async () => {
    const { trainer, tick } = await start();
    trainer.setLoop(true);
    trainer.play();
    tick(0);
    tick(80);
    expect(trainer.playing.value).toBe(true);
    expect(trainer.runResult.value).toBeNull();
    expect(useHistory().byLesson).toEqual({});
  });

  it("starts on Link's grid while joined, and on none once Link has been left", async () => {
    const starts = vi.spyOn(Transport.prototype, "start");
    const joined = { enabled: true, available: true, tempo: 88, phase: 2.5, peers: 1, clockMicros: 1_000_000 };
    const left = { enabled: false, available: true, tempo: 0, phase: 0, peers: 0, clockMicros: 0 };

    let { trainer } = await start();
    trainer.followLink(joined);
    trainer.play();
    expect(starts.mock.lastCall?.[2]).toMatchObject({ beat: 2.5 });
    session.stop();

    // Left again: the grid is dropped there and then, not left to grow old.
    // Before the first sound of a sitting the audio clock still reads 0, and
    // a grid's age never comes to anything.
    ({ trainer } = await start());
    trainer.followLink(joined);
    trainer.followLink(left);
    trainer.play();
    expect(starts.mock.lastCall?.[2]).toBeUndefined();
    session.stop();

    // And the state Rust answers with when Link is off is all zeroes, which
    // is no grid to start on: followed like any other, it would put beat 0
    // at the moment it arrived.
    ({ trainer } = await start());
    trainer.followLink(left);
    trainer.play();
    expect(starts.mock.lastCall?.[2]).toBeUndefined();
    starts.mockRestore();
  });

  it("starts a second run without a stale result", async () => {
    const { trainer, tick } = await start();
    trainer.play();
    tick(110);
    expect(trainer.runComplete.value).toBe(true);
    trainer.play();
    expect(trainer.runComplete.value).toBe(false);
    expect(trainer.playing.value).toBe(true);
  });

  // The count of repeats spawned starts again with each run. Left where the
  // last run ended, the next one has no notes: nothing to miss, and a run
  // nobody played finishes clean.
  it("grades every note of a second run, and of a run started again after a stop", async () => {
    let { trainer, tick } = await start();
    const all = trainer.gradedCount.value * trainer.totalLoops.value;
    trainer.play();
    tick(110);
    trainer.play();
    tick(111);
    tick(330);
    expect([trainer.runResult.value?.tally.miss, trainer.runResult.value?.accuracy]).toEqual([all, 0]);
    session.stop();

    ({ trainer, tick } = await start());
    trainer.play();
    tick(0);
    tick(20);
    trainer.stop();
    trainer.play();
    tick(20);
    tick(140);
    expect([trainer.runResult.value?.tally.miss, trainer.runResult.value?.accuracy]).toEqual([all, 0]);
  });

  it("parks a run with nothing of it left: the counters and the flashes go with the result", async () => {
    const { trainer, tick, due } = await start();
    const figures = () => [
      trainer.accuracy.value,
      trainer.combo.value,
      trainer.bestCombo.value,
      trainer.pops.value.length,
    ];
    trainer.play();
    tick(0);
    expect(trainer.strike(trainer.onsets.value[0].lanes[0], due(0, 0))).toBe("perfect");
    tick(110);
    expect(trainer.runComplete.value).toBe(true);
    expect(trainer.bestCombo.value).toBe(1);
    expect(trainer.pops.value.length).toBeGreaterThan(0);
    trainer.park();
    expect(figures()).toEqual([100, 0, 0, 0]);
  });

  // A hold is closed before its note is let go of: swept after the prune, a
  // key held from before a gap was a hold nobody counted.
  it("counts a key held across a frame gap as held", async () => {
    const { trainer, tick, due } = await start();
    trainer.play();
    tick(0);
    const first = trainer.onsets.value[0];
    for (const lane of first.lanes) trainer.strike(lane, due(0, first.beat));
    tick(due(0, first.beat) + 0.05);
    tick(110);
    expect(trainer.runResult.value?.holds.held).toBe(first.lanes.length);
  });

  // The frame loop is what spawns a repeat's notes, and it stands still while
  // the window is covered; the controller does not. A strike brings its own
  // repeat with it, so a note played on its beat is that note, frames or no
  // frames, and a note nobody played is still a miss when the frames return.
  it.each([true, false])(
    "grades a run whose window was covered for the middle of it (played through: %s)",
    async (playedThrough) => {
      const { trainer, tick, pass, due } = await start();
      const notes = runNotes(trainer, due);
      const covered = (at: number) => at > due(1, 0) + 1 && at < due(5, 0) + 1;
      const unplayed = playedThrough ? 0 : notes.filter((n) => covered(n.at)).length;
      trainer.play();
      let next = 0;
      for (let t = 0; trainer.runResult.value === null && t < 200; t += 1 / 30) {
        for (; next < notes.length && notes[next].at <= t; next++) {
          const n = notes[next];
          if (covered(n.at) && !playedThrough) continue;
          expect(trainer.strike(n.lane, n.at)).toBe("perfect");
        }
        if (covered(t)) pass(t);
        else tick(t);
      }
      expect(unplayed > 0).toBe(!playedThrough);
      expect(trainer.runResult.value?.tally).toMatchObject({
        perfect: notes.length - unplayed,
        miss: unplayed,
      });
      expect(trainer.runResult.value?.wrong).toBe(0);
    },
  );

  // The library used to move on at the run's end, and the lesson changing
  // under the summary put the finished run away before it was ever drawn.
  it("ends a run that clears its lesson on its summary, still on that lesson", async () => {
    const { trainer, id, playClean } = await clearable();
    playClean();
    expect(trainer.runResult.value).toMatchObject({ cleared: true, accuracy: 1, step: null });
    await nextTick();
    expect(useLessons().current.id).toBe(id);
    expect(trainer.runComplete.value).toBe(true);
  });

  it("moves the library on when that summary is left", async () => {
    const { trainer, playClean } = await clearable();
    const lessons = useLessons();
    const next = lessons.lessons[lessons.currentIndex + 1];
    playClean();
    trainer.leave();
    expect(lessons.current.id).toBe(next.id);
    await nextTick();
    expect(trainer.runResult.value).toBeNull();
    expect(trainer.bpm.value).toBe(next.bpm);
  });

  it("stays on the lesson when it is run again after that and left part-way", async () => {
    const { trainer, id, tick, due, playClean } = await clearable();
    playClean();
    const t = due(trainer.totalLoops.value, 1);
    trainer.play();
    tick(t + 10);
    trainer.leave();
    expect(trainer.playing.value).toBe(false);
    expect(useLessons().current.id).toBe(id);
  });

  it.each(["nothing of it was played", "it was played clean, slower than the lesson"])(
    "moves nothing on from a run that did not clear its lesson: %s",
    async (how) => {
      const { trainer, id, tick, playClean } = await clearable();
      const clean = how.includes("clean");
      if (clean) playClean(trainer.bpm.value - 1);
      else {
        trainer.play();
        tick(110);
      }
      expect(trainer.runResult.value).toMatchObject({ cleared: false, accuracy: clean ? 1 : 0 });
      trainer.leave();
      expect(useLessons().current.id).toBe(id);
    },
  );

  it("moves on past the steps of songs, to the next lesson on home or nowhere", async () => {
    // First Chords is the last of the built-in lessons: the songs' steps
    // follow it in the list, and an imported clip follows them.
    const first = await start();
    first.playClean();
    first.trainer.leave();
    expect(useLessons().current.id).toBe(first.id);
    session.stop();

    const { id, trainer, playClean } = await start();
    const lessons = useLessons();
    lessons.addLesson({ ...lessons.current, id: "import-1", name: "Mine", source: "midi-import" });
    lessons.selectId(id);
    playClean();
    trainer.leave();
    expect(lessons.current.id).toBe("import-1");
  });

  it("never clears a step of a song: a step is passed, and stays the one chosen", async () => {
    const { trainer, id, playClean } = await start(true);
    playClean();
    expect(trainer.runResult.value?.cleared).toBe(false);
    expect(trainer.runResult.value?.step?.justPassed).toBe(true);
    trainer.leave();
    expect(useLessons().current.id).toBe(id);
  });
});
