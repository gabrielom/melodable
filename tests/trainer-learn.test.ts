import { afterEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { effectScope, ref, type EffectScope } from "vue";
import { useTrainer } from "../src/composables/useTrainer";
import { useLessons } from "../src/stores/lessons";
import { AudioEngine } from "../src/engine/audio";
import { START_DELAY } from "../src/engine/transport";
import { BUILTIN_SONGS } from "../src/data/songs";

/**
 * The trainer's half of the steps screen, and what a run does that only shows
 * with the window covered. `useTrainer` itself is driven, with the audio
 * clock, the frame loop and the stores faked, as in `trainer.test.ts`; here
 * the notes the trainer asks the audio engine for are kept as well.
 */
vi.mock("vue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("vue")>()),
  onMounted: (start: () => void) => start(),
  onUnmounted: vi.fn(),
}));

describe("the trainer on the steps screen, and across a covered window", () => {
  let session: EffectScope;
  afterEach(() => {
    session.stop();
    vi.unstubAllGlobals();
  });

  function start(which: "lesson" | "step", learn: boolean) {
    session = effectScope();
    let frame!: FrameRequestCallback;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frame = cb;
      return 1;
    });
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }), setTimeout: () => 1 });
    setActivePinia(createPinia());
    const lessons = useLessons();
    const id =
      which === "step"
        ? BUILTIN_SONGS[0].course.lessonIds[0]
        : lessons.lessons.find((l) => l.name === "First Chords")!.id;
    lessons.selectId(id);
    const lesson = lessons.current;
    let now = 0;
    const audio = new AudioEngine();
    vi.spyOn(audio, "now", "get").mockImplementation(() => now);
    /** Every note asked of the audio engine: when it is to sound, and when it was asked for. */
    const sounded: { at: number; asked: number }[] = [];
    vi.spyOn(audio, "playNote").mockImplementation((_midi: number, at?: number) => {
      sounded.push({ at: at ?? now, asked: now });
    });
    const cancelled: string[][] = [];
    vi.spyOn(audio, "cancelScheduled").mockImplementation((...buses: string[]) => {
      cancelled.push(buses);
    });
    const learnOn = ref(learn);
    const trainer = session.run(() => useTrainer(audio, ref(null), undefined, learnOn))!;
    const secPerBeat = 60 / lesson.bpm;
    return {
      trainer,
      lesson,
      sounded,
      cancelled,
      secPerBeat,
      loopSeconds: lesson.bars * lesson.beatsPerBar * secPerBeat,
      /** One frame, with the audio clock reading `seconds`. */
      tick(seconds: number) {
        now = seconds;
        frame(seconds * 1000);
      },
      /** The audio clock goes on with no frame drawn: the window is covered. */
      pass(seconds: number) {
        now = seconds;
      },
    };
  }

  /** Notes asked for after their own time had gone by: each sounds at once. */
  const late = (sounded: { at: number; asked: number }[]) => sounded.filter((n) => n.at < n.asked - 0.05);

  it("LISTEN plays the step once and stops by itself", () => {
    const s = start("step", true);
    s.trainer.setListening(true);
    expect(s.trainer.listening.value).toBe(true);
    for (let t = 0; t < s.loopSeconds + 1; t += 1 / 30) s.tick(t);
    expect(s.trainer.listening.value).toBe(false);
    expect(s.sounded.length).toBe(s.lesson.notes.length);
    expect(late(s.sounded)).toEqual([]);
    // Played to its end it is not cut: the last notes ring out.
    expect(s.cancelled).toEqual([]);
  });

  it("LISTEN plays nothing of a gap in one burst when the frames come back", () => {
    const s = start("step", true);
    s.trainer.setListening(true);
    for (let t = 0; t < 1; t += 1 / 30) s.tick(t);
    const before = s.sounded.length;
    // Covered from one second in until half a beat before the step ends.
    s.tick(s.loopSeconds - s.secPerBeat / 2);
    const after = s.sounded.slice(before);
    expect(late(after)).toEqual([]);
    expect(s.sounded.length).toBeLessThan(s.lesson.notes.length);
  });

  it("LISTEN covered for the whole step plays none of it afterwards", () => {
    const s = start("step", true);
    s.trainer.setListening(true);
    s.tick(0);
    const before = s.sounded.length;
    s.tick(s.loopSeconds + 5);
    expect(late(s.sounded.slice(before))).toEqual([]);
    expect(s.trainer.listening.value).toBe(false);
  });

  it("Start ends LISTEN and NOTE BY NOTE, with nothing left sounding or lit", () => {
    const s = start("step", true);
    s.trainer.setListening(true);
    for (let t = 0; t < 1; t += 1 / 30) s.tick(t);
    s.trainer.play();
    expect(s.trainer.listening.value).toBe(false);
    expect(s.trainer.listenKeys.value).toEqual([]);
    expect(s.cancelled.some((b) => b.includes("guide") && b.includes("notes"))).toBe(true);
    s.trainer.stop();
    s.trainer.park();

    s.trainer.setNoteByNote(true);
    expect(s.trainer.cuedKeys.value.length).toBeGreaterThan(0);
    s.trainer.play();
    expect(s.trainer.noteByNote.value).toBe(false);
    expect(s.trainer.cuedKeys.value).toEqual([]);
  });

  it("neither LISTEN nor NOTE BY NOTE starts off the steps screen, and leaving it ends both", async () => {
    const off = start("step", false);
    off.trainer.setListening(true);
    off.trainer.setNoteByNote(true);
    expect(off.trainer.listening.value).toBe(false);
    expect(off.trainer.noteByNote.value).toBe(false);
    session.stop();

    const s = start("step", true);
    s.trainer.setNoteByNote(true);
    expect(s.trainer.noteByNote.value).toBe(true);
    // The two are exclusive.
    s.trainer.setListening(true);
    expect(s.trainer.noteByNote.value).toBe(false);
    expect(s.trainer.listening.value).toBe(true);
  });

  it("NOTE BY NOTE moves on for the right keys and waits on a wrong one, with nothing graded", () => {
    const s = start("step", true);
    s.trainer.setNoteByNote(true);
    const first = s.trainer.onsets.value[0];
    const wrongKey = 1;
    expect(first.lanes).not.toContain(wrongKey);
    s.trainer.strike(wrongKey);
    expect(s.trainer.walkIndex.value).toBe(0);
    for (const lane of first.lanes) s.trainer.strike(lane);
    expect(s.trainer.walkIndex.value).toBe(1);
    expect(s.trainer.accuracy.value).toBe(100);
    expect(s.trainer.runResult.value).toBeNull();
  });

  it("a loop region played through a covered window charges no wrong notes", () => {
    const s = start("lesson", false);
    s.trainer.setLoop(true);
    s.trainer.play();
    const region = s.trainer.region.value!;
    const bpb = s.lesson.beatsPerBar;
    const regionBeats = region.bars * bpb;
    const patternBeats = s.lesson.bars * bpb;
    const due = (pass: number, beat: number) => START_DELAY + (bpb + pass * regionBeats + beat) * s.secPerBeat;
    const notes: { lane: number; at: number }[] = [];
    for (let pass = 0; pass < 6; pass++) {
      for (let r = 0; r * patternBeats < regionBeats; r++) {
        for (const o of s.trainer.onsets.value) {
          const beat = r * patternBeats + o.beat;
          if (beat < regionBeats) for (const lane of o.lanes) notes.push({ lane, at: due(pass, beat) });
        }
      }
    }
    notes.sort((a, b) => a.at - b.at);
    // Seen for the first pass, covered for the next three, seen again.
    const covered = (t: number) => t > due(1, 0) + 1 && t < due(4, 0) + 1;
    const results: Record<string, number> = {};
    let next = 0;
    for (let t = 0; t < due(5, 0); t += 1 / 30) {
      for (; next < notes.length && notes[next].at <= t; next++) {
        const r = String(s.trainer.strike(notes[next].lane, notes[next].at));
        results[r] = (results[r] ?? 0) + 1;
      }
      if (covered(t)) s.pass(t);
      else s.tick(t);
    }
    expect(results.wrong ?? 0).toBe(0);
    expect(results.perfect).toBe(next);
    expect(s.trainer.accuracy.value).toBe(100);
  });

  it("a finished run keeps the tempo it was played at when the bar's tempo moves", () => {
    const s = start("step", false);
    s.trainer.play();
    s.tick(0);
    s.tick(400);
    const played = s.trainer.runResult.value!.bpm;
    expect(played).toBe(s.lesson.bpm);
    s.trainer.setBpm(s.lesson.bpm + 10);
    expect(s.trainer.bpmLabel.value).toBe(s.lesson.bpm + 10);
    expect(s.trainer.runResult.value!.bpm).toBe(played);
  });
});

/**
 * A strike is placed by its connection's own count. Stamps are faked as
 * Windows and ALSA give them: seconds since that port was opened.
 */
describe("a clock a MIDI connection", () => {
  let session: EffectScope;
  afterEach(() => {
    session.stop();
    vi.unstubAllGlobals();
  });

  function start() {
    session = effectScope();
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }), setTimeout: () => 1 });
    setActivePinia(createPinia());
    let now = 0;
    const audio = new AudioEngine();
    vi.spyOn(audio, "now", "get").mockImplementation(() => now);
    const trainer = session.run(() => useTrainer(audio, ref(null)))!;
    /** A message stamped `sinceOpen` seconds into a port opened at `opened`, handled 4ms late. */
    const placed = (opened: number, sinceOpen: number, port: "main" | "daw" = "main") => {
      now = opened + sinceOpen + 0.004;
      return trainer.rawHitTime(sinceOpen * 1e6, port) - (opened + sinceOpen);
    };
    return { trainer, placed };
  }

  it("a device reopened is timed from its own opening, not the last one's", () => {
    const { trainer, placed } = start();
    for (let i = 0; i < 20; i++) placed(10, 5 + i);
    // Unplugged, and back: the app heard the device change and reopened it.
    trainer.forgetMidiClocks();
    const errors: number[] = [];
    for (let i = 0; i < 40; i++) errors.push(placed(300, 2 + i * 0.5));
    expect(Math.max(...errors.map(Math.abs))).toBeLessThan(0.01);
  });

  it("the DAW port, opened a moment after the main one, does not borrow its count", () => {
    const { placed } = start();
    const errors: number[] = [];
    for (let i = 0; i < 10; i++) {
      placed(10, 5 + i, "main");
      errors.push(placed(10.05, 5 + i + 0.2, "daw"));
    }
    expect(Math.max(...errors.map(Math.abs))).toBeLessThan(0.01);
  });
});
