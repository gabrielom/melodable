import { describe, it, expect } from "vitest";
import {
  keyGeometry,
  isWhiteKey,
  noteName,
  countWhiteKeys,
  normalizeRange,
  pitchBounds,
} from "../src/engine/pitch";
import {
  noteToPad,
  padLaneOf,
  looksLikeDrums,
  padPosition,
  PADS,
  PAD_KEY_MAP,
  PAD_TO_NOTE,
} from "../src/engine/gm";

describe("piano key geometry", () => {
  const W = 20; // white key width

  it("identifies white and black keys", () => {
    expect(isWhiteKey(60)).toBe(true); // C4
    expect(isWhiteKey(61)).toBe(false); // C#4
    expect(isWhiteKey(71)).toBe(true); // B4
    expect(isWhiteKey(70)).toBe(false); // A#4
  });

  it("places the first white key at x=0", () => {
    const g = keyGeometry(60, 60, W);
    expect(g.x).toBe(0);
    expect(g.isBlack).toBe(false);
    expect(g.width).toBe(W);
  });

  it("advances one white-key width per white key", () => {
    expect(keyGeometry(62, 60, W).x).toBe(W); // D4 is the 2nd white key
    expect(keyGeometry(64, 60, W).x).toBe(2 * W); // E4
    expect(keyGeometry(65, 60, W).x).toBe(3 * W); // F4
  });

  it("straddles black keys across the white-key boundary", () => {
    const g = keyGeometry(61, 60, W); // C#4
    expect(g.isBlack).toBe(true);
    expect(g.width).toBeCloseTo(W * 0.6);
    // centre of the black key should sit on the C/D boundary
    expect(g.x + g.width / 2).toBeCloseTo(W);
  });

  it("never lets a black key collide with the next octave's", () => {
    const cSharp = keyGeometry(61, 60, W);
    const dSharp = keyGeometry(63, 60, W);
    expect(cSharp.x + cSharp.width).toBeLessThan(dSharp.x);
  });

  it("names notes with the right octave", () => {
    expect(noteName(60)).toBe("C4");
    expect(noteName(69)).toBe("A4");
    expect(noteName(61)).toBe("C#4");
  });

  it("counts white keys in a range", () => {
    expect(countWhiteKeys(60, 72)).toBe(8); // C4..C5 inclusive
  });

  it("snaps ranges out to white keys", () => {
    expect(normalizeRange(61, 70)).toEqual([60, 71]);
  });

  it("finds the lowest and highest note of a part, wherever they stand in it", () => {
    const part = [64, 48, 72, 60, 55].map((pitch) => ({ pitch }));
    expect(pitchBounds(part)).toEqual({ low: 48, high: 72 });
    expect(pitchBounds([{ pitch: 61 }])).toEqual({ low: 61, high: 61 });
  });

  it("takes a part longer than a spread of arguments could hand over", () => {
    // `Math.min(...pitches)` passes every note as an argument and runs out of
    // stack on a list this long; the bounds are read in a loop instead.
    const long = Array.from({ length: 200_000 }, (_, i) => ({ pitch: 36 + (i % 49) }));
    expect(pitchBounds(long)).toEqual({ low: 36, high: 84 });
  });
});

describe("GM drum mapping", () => {
  it("maps the essentials to the right pads", () => {
    expect(PADS[noteToPad(36)!].type).toBe("kick");
    expect(PADS[noteToPad(38)!].type).toBe("snare");
    expect(PADS[noteToPad(42)!].type).toBe("hatClosed");
    expect(PADS[noteToPad(46)!].type).toBe("hatOpen");
  });

  it("returns null for unmapped notes", () => {
    expect(noteToPad(21)).toBeNull();
  });

  it("never plays a pad with a note that is only numbered like one", () => {
    // A pads lesson's lanes are pad indexes, and so were the sixteen lowest
    // notes of the range: note 12, an octave of C nobody mapped, was the kick.
    expect(padLaneOf(36)).toBe(12);
    const lanes = new Set<number>();
    for (let note = 0; note < 128; note++) {
      const lane = padLaneOf(note);
      const pad = noteToPad(note);
      if (pad !== null) expect(lane, `note ${note}`).toBe(pad);
      else {
        expect(lane, `note ${note}`).toBeLessThan(0);
        expect(lanes.has(lane), `note ${note}`).toBe(false);
        lanes.add(lane);
      }
    }
  });

  it("detects drum clips", () => {
    expect(looksLikeDrums([36, 38, 42, 42, 36])).toBe(true);
    expect(looksLikeDrums([60, 62, 64, 65])).toBe(false);
    expect(looksLikeDrums([60, 62], 9)).toBe(true); // channel 10
    // every note the map knows counts, the shaker at 82 included
    expect(looksLikeDrums([82, 82, 82, 60])).toBe(true);
  });

  it("gives every pad a note of its own that routes back to it", () => {
    // Tom Lo said 45, which the map sends to Tom Mid: clicked on screen, the
    // monitor logged a note that hardware sending it would have lit another
    // pad with.
    PADS.forEach((pad, i) => {
      expect(noteToPad(pad.outNote), pad.name).toBe(i);
      expect(PAD_TO_NOTE[i], pad.name).toBe(pad.outNote);
    });
    expect(new Set(PADS.map((p) => p.outNote)).size).toBe(PADS.length);
  });
});

describe("pad layout", () => {
  it("has 16 pads with unique keys", () => {
    expect(PADS).toHaveLength(16);
    expect(Object.keys(PAD_KEY_MAP)).toHaveLength(16);
  });

  it("puts the kick bottom-left, MPC style", () => {
    expect(PADS[12].type).toBe("kick");
  });
});

describe("pad positions", () => {
  it("places pads on the 4x4 grid, labelling rows from the bottom", () => {
    expect(padPosition(0, "4x4")).toMatchObject({ row: 0, col: 0, rows: 4, cols: 4, label: "D1" });
    expect(padPosition(12, "4x4").label).toBe("A1"); // kick, bottom-left
    expect(padPosition(15, "4x4").label).toBe("A4");
  });

  it("reflows the same pads onto two rows of eight", () => {
    const p = padPosition(12, "2x8"); // kick stays bottom-left
    expect(p).toMatchObject({ row: 1, col: 0, rows: 2, cols: 8, label: "A1" });
    // the 4x4's bottom row takes the left half of the 2x8's bottom row
    expect(padPosition(15, "2x8").col).toBe(3); // snare 2 -> bottom col 4
    expect(padPosition(8, "2x8").col).toBe(4); // closed hat -> bottom col 5
    expect(padPosition(11, "2x8").col).toBe(7); // tom lo -> bottom col 8
    // 4x4 rows 0-1 form the top row, row 1 on the left
    expect(padPosition(4, "2x8")).toMatchObject({ row: 0, col: 0, label: "B1" });
    expect(padPosition(0, "2x8")).toMatchObject({ row: 0, col: 4, label: "B5" });
  });

  it("gives all 16 pads a unique cell in both layouts", () => {
    for (const layout of ["4x4", "2x8"] as const) {
      const seen = new Set(
        PADS.map((_, i) => {
          const p = padPosition(i, layout);
          return `${p.row}:${p.col}`;
        }),
      );
      expect(seen.size, layout).toBe(16);
    }
  });
});

describe("noteName", () => {
  it("names a bare MIDI number, in sharps, with middle C as C4", () => {
    expect(noteName(60)).toBe("C4");
    expect(noteName(61)).toBe("C#4");
    expect(noteName(71)).toBe("B4");
    expect(noteName(21)).toBe("A0");
  });
});
