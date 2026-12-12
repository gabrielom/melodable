import { describe, expect, it } from "vitest";
import { PEDAL_DOWN_AT, SUSTAIN_CC, SustainPedal } from "@/engine/pedal";
import { Scorer, type TargetNote } from "@/engine/scoring";

describe("the sustain pedal", () => {
  it("is controller 64, down from 64", () => {
    expect(SUSTAIN_CC).toBe(64);
    expect(PEDAL_DOWN_AT).toBe(64);
  });

  it("lets a note go at once while it is up", () => {
    const pedal = new SustainPedal();
    expect(pedal.keyUp(60)).toBe(true);
  });

  it("keeps a note let go under it sounding until it comes up", () => {
    const pedal = new SustainPedal();
    expect(pedal.move(127)).toEqual([]);
    expect(pedal.keyUp(60)).toBe(false);
    expect(pedal.keyUp(64)).toBe(false);
    expect(pedal.move(0)).toEqual([60, 64]);
    // and nothing is owed after that
    expect(pedal.move(127)).toEqual([]);
    expect(pedal.move(0)).toEqual([]);
  });

  it("counts only crossing the line, as a continuous pedal sends every value on the way", () => {
    const pedal = new SustainPedal();
    pedal.move(127);
    expect(pedal.move(127)).toEqual([]);
    expect(pedal.move(100)).toEqual([]);
    pedal.keyUp(60);
    expect(pedal.move(PEDAL_DOWN_AT)).toEqual([]); // still down
    expect(pedal.move(PEDAL_DOWN_AT - 1)).toEqual([60]);
    expect(pedal.move(0)).toEqual([]);
  });

  it("ends a note it is holding when that key is struck again", () => {
    const pedal = new SustainPedal();
    pedal.move(127);
    pedal.keyUp(60);
    expect(pedal.keyDown(60)).toBe(true);
    // The new note is under the finger, so the pedal is not holding it yet.
    expect(pedal.keyDown(60)).toBe(false);
    expect(pedal.keyUp(60)).toBe(false);
    expect(pedal.move(0)).toEqual([60]);
  });

  it("leaves a key still under the finger to the finger", () => {
    const pedal = new SustainPedal();
    pedal.move(127);
    // 60 is struck and still down when the pedal comes up
    expect(pedal.keyDown(60)).toBe(false);
    expect(pedal.move(0)).toEqual([]);
    expect(pedal.keyUp(60)).toBe(true);
  });

  it("holds nothing that was let go before it went down", () => {
    const pedal = new SustainPedal();
    expect(pedal.keyUp(60)).toBe(true);
    pedal.move(127);
    expect(pedal.move(0)).toEqual([]);
  });

  it("forgets everything when the device changes", () => {
    const pedal = new SustainPedal();
    pedal.move(127);
    pedal.keyUp(60);
    pedal.reset();
    expect(pedal.keyUp(62)).toBe(true);
    expect(pedal.move(0)).toEqual([]);
  });
});

/**
 * The pedal and the scorer together, wired the way the app wires them: a key
 * let go closes its hold only if the pedal says so, a key struck again first
 * ends whatever the pedal was holding there, and the pedal coming up closes
 * every hold it kept open. spb = 1, so times are beats.
 */
describe("a hold under the pedal", () => {
  const timeOf = (loop: number, beat: number) => loop * 8 + beat;

  function rig(targets: TargetNote[]) {
    const s = new Scorer(targets);
    s.spawnLoop(0, timeOf);
    const pedal = new SustainPedal();
    return {
      s,
      strike(lane: number, t: number) {
        if (pedal.keyDown(lane)) s.release(lane, t);
        s.hit(lane, t);
      },
      letGo(lane: number, t: number) {
        if (pedal.keyUp(lane)) s.release(lane, t);
      },
      foot(value: number, t: number) {
        for (const lane of pedal.move(value)) s.release(lane, t);
      },
    };
  }

  /** One two-beat hold on middle C. */
  const held: TargetNote[] = [{ lane: 60, beat: 0, duration: 2, written: 2 }];

  it("is held for as long as the pedal is", () => {
    const r = rig(held);
    r.foot(127, -0.5);
    r.strike(60, 0);
    r.letGo(60, 0.4);
    expect(r.s.instances[0].hold).toBeNull(); // still sounding
    r.foot(0, 1.9);
    expect(r.s.instances[0].hold).toBe("held");
    expect(r.s.instances[0].releasedAt).toBe(1.9);
  });

  it("is dropped when the pedal comes up early, as when the finger does", () => {
    const r = rig(held);
    r.foot(127, -0.5);
    r.strike(60, 0);
    r.letGo(60, 0.4);
    r.foot(0, 0.6);
    expect(r.s.instances[0].hold).toBe("dropped");
    expect(r.s.instances[0].releasedAt).toBe(0.6);
  });

  it("closes itself at the written end like any hold, and the pedal owes nothing after", () => {
    const r = rig(held);
    r.foot(127, -0.5);
    r.strike(60, 0);
    r.letGo(60, 0.4);
    const closed = r.s.sweepHolds(2.5);
    expect(closed.map((i) => i.hold)).toEqual(["held"]);
    r.foot(0, 3);
    expect(r.s.holdTally).toEqual({ held: 1, short: 0, dropped: 0 });
  });

  it("changes nothing without the pedal", () => {
    const r = rig(held);
    r.strike(60, 0);
    r.letGo(60, 0.4);
    expect(r.s.instances[0].hold).toBe("dropped");
    expect(r.s.instances[0].releasedAt).toBe(0.4);
  });

  it("ends where the key is struck again, even by a strike that hits nothing", () => {
    // The scorer closes a hold on a strike only when the strike is graded, so
    // without the pedal's word a wrong note would leave the old one ringing on.
    const r = rig(held);
    r.foot(127, -0.5);
    r.strike(60, 0);
    r.letGo(60, 0.4);
    r.strike(60, 1.2);
    expect(r.s.instances[0].hold).toBe("short");
    expect(r.s.instances[0].releasedAt).toBe(1.2);
    r.letGo(60, 1.3);
    r.foot(0, 1.5);
    expect(r.s.holdTally).toEqual({ held: 0, short: 1, dropped: 0 });
  });

  it("starts a hold of its own for the note struck again", () => {
    const r = rig([
      { lane: 60, beat: 0, duration: 2, written: 2 },
      { lane: 60, beat: 2, duration: 2, written: 2 },
    ]);
    r.foot(127, -0.5);
    r.strike(60, 0);
    r.letGo(60, 0.3);
    r.strike(60, 2);
    r.letGo(60, 2.3);
    expect(r.s.instances.map((i) => i.hold)).toEqual(["held", null]);
    r.foot(0, 3.9);
    expect(r.s.instances.map((i) => i.hold)).toEqual(["held", "held"]);
    expect(r.s.instances[1].releasedAt).toBe(3.9);
  });
});
