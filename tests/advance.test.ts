import { describe, it, expect } from "vitest";
import { CLEAR_MARK, clearsLesson } from "../src/engine/advance";

describe("clearing a lesson", () => {
  it("takes one strong run at the lesson's own tempo", () => {
    expect(clearsLesson(0.95, 100, 100)).toBe(true);
    expect(clearsLesson(CLEAR_MARK, 100, 100)).toBe(true);
  });

  it("is not earned by a weaker run", () => {
    expect(clearsLesson(0.7, 100, 100)).toBe(false);
    expect(clearsLesson(0.89, 100, 100)).toBe(false);
  });

  it("is not earned below the lesson's tempo, and is above it", () => {
    expect(clearsLesson(0.95, 90, 100)).toBe(false);
    expect(clearsLesson(0.95, 99, 100)).toBe(false);
    expect(clearsLesson(0.95, 120, 100)).toBe(true);
  });

  it("is earned at the lesson's tempo as Ableton Link reports it", () => {
    // 78 BPM, to the whole microsecond a beat that Link sends.
    expect(clearsLesson(0.95, 60e6 / 769231, 78)).toBe(true);
  });

  it("remembers nothing: a run is judged on its own", () => {
    // The class this replaced kept a streak, which at a streak of one was a
    // number that was always zero. A weak run after a strong one, or before
    // it, changes neither.
    expect(clearsLesson(0.95, 100, 100)).toBe(true);
    expect(clearsLesson(0.7, 100, 100)).toBe(false);
    expect(clearsLesson(0.95, 100, 100)).toBe(true);
  });
});
