import { afterEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { effectScope, ref, type EffectScope } from "vue";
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

  async function start(song = false) {
    session = effectScope();
    let frame!: FrameRequestCallback;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frame = cb;
      return 1;
    });
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }), setTimeout: () => 1 });
    setActivePinia(createPinia());
    const lessons = useLessons();
    const id = song ? BUILTIN_SONGS[0].course.lessonIds[0] : lessons.lessons.find((l) => l.name === "First Chords")!.id;
    lessons.selectId(id);
    const lesson = lessons.current;
    let now = 0;
    const audio = new AudioEngine();
    vi.spyOn(audio, "now", "get").mockImplementation(() => now);
    const trainer = session.run(() => useTrainer(audio, ref(null)))!;
    const secPerBeat = 60 / lesson.bpm;
    const loopBeats = lesson.bars * lesson.beatsPerBar;
    return {
      trainer,
      id,
      /** One frame, with the audio clock reading `seconds`. */
      tick(seconds: number) {
        now = seconds;
        frame(seconds * 1000);
      },
      /** The audio clock goes on with no frame drawn: the window is covered. */
      pass(seconds: number) {
        now = seconds;
      },
      /** When a beat of a repeat is due, for a run started with the clock at 0. */
      due: (repeat: number, beat: number) =>
        START_DELAY + (lesson.beatsPerBar + repeat * loopBeats + beat) * secPerBeat,
    };
  }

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
});
