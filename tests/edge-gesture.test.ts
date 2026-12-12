import { describe, it, expect } from "vitest";
import {
  DRUM_CHANNEL,
  EdgeWatcher,
  GESTURE_WINDOW,
  KEYBOARD_SPANS,
  edgeGesture as detect,
  keySpanFromName,
  type HeldNote,
} from "../src/engine/edge-gesture";

/** Which gesture, if any — most tests only care about that. */
const edgeGesture = (held: HeldNote[], padsLesson: boolean, keySpan = 0) =>
  detect(held, padsLesson, keySpan)?.kind ?? null;

/** Four notes struck together on one channel, a few ms apart. */
const grab = (notes: number[], channel = 0, t0 = 10): HeldNote[] =>
  notes.map((note, i) => ({ note, channel, at: t0 + i * 0.03 }));

/** A 49-key keyboard's outermost keys are 48 semitones apart. */
const SPAN_49 = 48;

describe("the keyboard's edges", () => {
  it("fires on the two lowest and two highest keys of a 37-key keyboard (C3–C6)", () => {
    expect(edgeGesture(grab([48, 49, 83, 84]), false)).toBe("keys");
  });

  it("fires on the two outermost white keys, as the user's hands landed (C3 D3, B6 C7)", () => {
    expect(edgeGesture(grab([48, 50, 95, 96]), false)).toBe("keys");
    expect(edgeGesture(grab([48, 50, 83, 84]), false)).toBe("keys");
  });

  it("fires whatever the size or octave — 25, 49, 61 and 88 keys", () => {
    expect(edgeGesture(grab([48, 49, 71, 72]), false)).toBe("keys"); // 25: C3–C5
    expect(edgeGesture(grab([36, 37, 83, 84]), false)).toBe("keys"); // 49: C2–C6
    expect(edgeGesture(grab([36, 37, 95, 96]), false)).toBe("keys"); // 61: C2–C7
    expect(edgeGesture(grab([21, 22, 107, 108]), false)).toBe("keys"); // 88: A0–C8
    expect(edgeGesture(grab([60, 61, 95, 96]), false)).toBe("keys"); // shifted up
  });

  it("fires on keyboards that do not run C to C — 32, 73 and 76 keys", () => {
    expect(edgeGesture(grab([41, 43, 71, 72]), false)).toBe("keys"); // 32: F2–C5
    expect(edgeGesture(grab([28, 29, 98, 100]), false)).toBe("keys"); // 73: E1–E7
    expect(edgeGesture(grab([28, 29, 101, 103]), false)).toBe("keys"); // 76: E1–G7
  });

  it("fires in any order the fingers land, and in a pads lesson too", () => {
    expect(edgeGesture(grab([84, 48, 83, 49]), false)).toBe("keys");
    expect(edgeGesture(grab([48, 49, 83, 84]), true)).toBe("keys");
  });

  it("does not fire on music", () => {
    expect(edgeGesture(grab([60, 64, 67, 72]), false)).toBeNull(); // a C chord, doubled
    expect(edgeGesture(grab([60, 61, 63, 64]), false)).toBeNull(); // a cluster
    expect(edgeGesture(grab([60, 61, 70, 71]), false)).toBeNull(); // pairs under an octave apart
    expect(edgeGesture(grab([48, 51, 93, 96]), false)).toBeNull(); // pairs a third wide
    expect(edgeGesture(grab([48, 52, 79, 84]), false)).toBeNull(); // an open C voicing
    expect(edgeGesture(grab([48, 49, 83]), false)).toBeNull(); // three of the four
  });

  it("does not fire on two hands moving by step — the bar that stopped the user's run", () => {
    // Bar 4 of the Lavoe intro, played legato: D4 and F5 still down while E♭4
    // and G5 are struck. A semitone below, a whole tone above, 17 across.
    const legato: HeldNote[] = [
      { note: 62, channel: 0, at: 10 },
      { note: 77, channel: 0, at: 10 },
      { note: 63, channel: 0, at: 10.3 },
      { note: 79, channel: 0, at: 10.3 },
    ];
    expect(edgeGesture(legato, false)).toBeNull();
    expect(edgeGesture(legato, false, SPAN_49)).toBeNull();
  });

  it("needs the outer notes as far apart as a keyboard is wide, even with the size unknown", () => {
    // Scales hands together, two and three octaves apart: tight pairs, but 26
    // and 38 across, and no keyboard is 27 or 39 keys.
    expect(edgeGesture(grab([48, 50, 72, 74]), false)).toBeNull();
    expect(edgeGesture(grab([48, 50, 84, 86]), false)).toBeNull();
    for (const span of KEYBOARD_SPANS) {
      expect(edgeGesture(grab([36, 38, 36 + span - 1, 36 + span]), false)).toBe("keys");
      // One key short of the top is not the edge — unless that happens to be
      // the next size down, as 24 keys are to 25.
      const short = KEYBOARD_SPANS.includes(span - 1) ? "keys" : null;
      expect(edgeGesture(grab([36, 38, 36 + span - 2, 36 + span - 1]), false)).toBe(short);
    }
  });

  it("is this keyboard's own width once that is known", () => {
    // On a 49-key keyboard, C3 D3 with B5 C6 is three octaves in the middle of
    // it — a 37-key keyboard's corners, and here just two hands playing.
    expect(edgeGesture(grab([48, 50, 83, 84]), false, SPAN_49)).toBeNull();
    expect(edgeGesture(grab([48, 50, 71, 72]), false, SPAN_49)).toBeNull();
    expect(edgeGesture(grab([48, 50, 95, 96]), false, SPAN_49)).toBe("keys");
    expect(edgeGesture(grab([36, 38, 83, 84]), false, SPAN_49)).toBe("keys"); // an octave down
  });

  it("takes a grab wider than the keyboard was thought to be, and says how wide", () => {
    // Nobody can hold keys further apart than the keyboard: the figure was low.
    const g = detect(grab([36, 38, 95, 96]), false, SPAN_49);
    expect(g).toMatchObject({ kind: "keys", span: 60 });
  });

  it("needs the four struck as one grab, not built up over time", () => {
    const slow: HeldNote[] = [
      { note: 48, channel: 0, at: 10 },
      { note: 49, channel: 0, at: 10.1 },
      { note: 83, channel: 0, at: 10.2 },
      { note: 84, channel: 0, at: 10.2 + GESTURE_WINDOW + 0.1 },
    ];
    expect(edgeGesture(slow, false)).toBeNull();
  });

  it("waits for a hand that sets one pair down before the other", () => {
    // Left pair, a pause, then the right pair: 0.9s end to end.
    const twoHanded: HeldNote[] = [
      { note: 48, channel: 0, at: 10 },
      { note: 49, channel: 0, at: 10.05 },
      { note: 83, channel: 0, at: 10.85 },
      { note: 84, channel: 0, at: 10.9 },
    ];
    expect(edgeGesture(twoHanded, false)).toBe("keys");
  });

  it("says when the grab began, so its strikes can be taken back", () => {
    const g = detect(grab([84, 48, 83, 49], 0, 20), false);
    expect(g?.since).toBe(20);
  });

  it("ignores a note held from earlier, and refuses a fifth in the grab", () => {
    const sustained: HeldNote = { note: 40, channel: 0, at: 2 };
    expect(edgeGesture([sustained, ...grab([48, 49, 83, 84])], false)).toBe("keys");
    expect(edgeGesture(grab([48, 49, 60, 83, 84]), false)).toBeNull();
  });
});

describe("the keyboard's width, read off its port name", () => {
  it("reads the key count where the name carries one", () => {
    expect(keySpanFromName("Launchkey MK4 49 MIDI Out")).toBe(48);
    expect(keySpanFromName("Launchkey MK4 37 MIDI Out")).toBe(36);
    expect(keySpanFromName("Launchkey Mini 25 MK4")).toBe(24);
    expect(keySpanFromName("Keystation 88 MK3")).toBe(87);
    expect(keySpanFromName("KOMPLETE KONTROL S61 MK2")).toBe(60);
    expect(keySpanFromName("LPK25")).toBe(24);
  });

  it("says nothing when the name has no size in it", () => {
    expect(keySpanFromName("")).toBe(0);
    expect(keySpanFromName("LKMK4 MIDI In")).toBe(0);
    expect(keySpanFromName("MPK mini 3")).toBe(0);
    expect(keySpanFromName("Digital Piano")).toBe(0);
    expect(keySpanFromName("IAC Driver Bus 1")).toBe(0);
  });

  it("reads whole numbers only — MPK249 is not a 49 it can vouch for", () => {
    expect(keySpanFromName("MPK249")).toBe(0);
    expect(keySpanFromName("Roland A-500PRO")).toBe(0);
  });

  it("says nothing when the name holds two different sizes", () => {
    expect(keySpanFromName("Keys 49 into 61")).toBe(0);
  });
});

describe("the gesture through a sitting", () => {
  const KEYS = 0;
  /** Strike notes one after another from `t0`; the last strike's answer. */
  function strike(w: EdgeWatcher, notes: number[], t0: number, channel = KEYS, padsLesson = false) {
    let last: ReturnType<EdgeWatcher["down"]> = null;
    notes.forEach((note, i) => (last = w.down(note, channel, t0 + i * 0.03, padsLesson)));
    return last as ReturnType<EdgeWatcher["down"]>;
  }
  const letGo = (w: EdgeWatcher, notes: number[], channel = KEYS) => notes.forEach((n) => w.up(n, channel));

  const CORNERS_49 = [48, 50, 95, 96];
  const CORNERS_37 = [48, 50, 83, 84];

  it("fires once per grab, and again only after the hand has come off", () => {
    const w = new EdgeWatcher();
    expect(strike(w, CORNERS_49, 10)).toMatchObject({ kind: "keys", span: 48, since: 10 });
    // Still resting on the corners: a fifth note is just a note.
    expect(w.down(60, KEYS, 10.5, false)).toBeNull();
    w.up(60, KEYS);
    // Three let go and struck again while the fourth never left: not a new grab.
    letGo(w, [50, 95, 96]);
    expect(strike(w, [50, 95, 96], 11)).toBeNull();
    letGo(w, CORNERS_49);
    expect(strike(w, CORNERS_49, 12)).toMatchObject({ kind: "keys" });
  });

  it("rearms on a note struck again, so one lost note-off cannot disarm it", () => {
    const w = new EdgeWatcher();
    expect(strike(w, CORNERS_49, 10)).toMatchObject({ kind: "keys" });
    letGo(w, [50, 95, 96]); // the note-off for 48 never arrives
    expect(strike(w, CORNERS_49, 14)).toMatchObject({ kind: "keys", since: 14 });
  });

  it("learns the keyboard's width from the first grab, and holds music to it afterwards", () => {
    const w = new EdgeWatcher();
    // Width unknown: three octaves across could be a 37-key keyboard's ends.
    expect(strike(w, CORNERS_37, 10)).toMatchObject({ kind: "keys", span: 36 });
    letGo(w, CORNERS_37);
    // The real corners turn out wider. Taken — nothing else can be that wide.
    expect(strike(w, CORNERS_49, 12)).toMatchObject({ kind: "keys", span: 48 });
    letGo(w, CORNERS_49);
    // From here three octaves across is two hands in the middle of the keyboard.
    expect(strike(w, CORNERS_37, 14)).toEqual({ kind: "refused", span: 36, keySpan: 48 });
    letGo(w, CORNERS_37);
    // And the width never shrinks back.
    expect(strike(w, CORNERS_49, 16)).toMatchObject({ kind: "keys" });
    letGo(w, CORNERS_49);
    expect(strike(w, CORNERS_37, 18)).toMatchObject({ kind: "refused" });
  });

  it("starts from the port's name when a device is opened", () => {
    const w = new EdgeWatcher();
    w.reset("Launchkey MK4 49 MIDI Out");
    expect(strike(w, CORNERS_37, 10)).toEqual({ kind: "refused", span: 36, keySpan: 48 });
    letGo(w, CORNERS_37);
    expect(strike(w, CORNERS_49, 12)).toMatchObject({ kind: "keys", span: 48 });
  });

  it("treats a size in the name as a floor: a wider keyboard is still taken", () => {
    // Yamaha's NP-32 has 76 keys.
    const w = new EdgeWatcher();
    w.reset("Yamaha NP-32");
    expect(strike(w, [28, 29, 101, 103], 10)).toMatchObject({ kind: "keys", span: 75 });
  });

  it("forgets everything when the device changes", () => {
    const w = new EdgeWatcher();
    strike(w, CORNERS_49, 10); // learned 48, and all four still held
    w.reset("");
    // The old device's held notes are gone, so this is a clean grab; and the
    // new device's width is unknown again, so 36 across is taken.
    expect(strike(w, CORNERS_37, 12)).toMatchObject({ kind: "keys", span: 36 });
  });

  it("reports a refusal only for a grab wide enough to be an attempt", () => {
    const w = new EdgeWatcher();
    // Under two octaves across is two hands playing; the monitor stays quiet.
    expect(strike(w, [62, 63, 77, 79], 10)).toBeNull();
    letGo(w, [62, 63, 77, 79]);
    // Wide, corner-shaped, and no keyboard's width: worth a line.
    expect(strike(w, [48, 50, 74, 76], 12)).toEqual({ kind: "refused", span: 28, keySpan: 0 });
  });

  it("plays the user's intro legato without firing", () => {
    // Bars 3–4 of the vamp as crotchets at 200 BPM, each note held a quarter
    // longer than written so every step overlaps the next — the playing that
    // stopped the run at bar 4.
    const beat = 60 / 200;
    const steps: [number, number][] = [
      [60, 75], [62, 77], [63, 79], [60, 75],
      [60, 75], [62, 77], [63, 79], [60, 75],
    ];
    type Ev = { t: number; on: boolean; note: number };
    const evs: Ev[] = [];
    steps.forEach((pair, i) => {
      for (const note of pair) {
        evs.push({ t: i * beat, on: true, note });
        evs.push({ t: (i + 1.25) * beat, on: false, note });
      }
    });
    evs.sort((a, b) => a.t - b.t || Number(a.on) - Number(b.on));
    for (const name of ["", "Launchkey MK4 49 MIDI Out"]) {
      const w = new EdgeWatcher();
      w.reset(name);
      const answers = evs.map((e) => (e.on ? w.down(e.note, KEYS, e.t, false) : (w.up(e.note, KEYS), null)));
      expect(answers.filter(Boolean)).toEqual([]);
    }
  });

  it("takes the pads' corners too, and learns nothing about the keys from them", () => {
    const w = new EdgeWatcher();
    expect(strike(w, [36, 39, 48, 51], 10, DRUM_CHANNEL)).toMatchObject({ kind: "pads", since: 10 });
    letGo(w, [36, 39, 48, 51], DRUM_CHANNEL);
    expect(strike(w, CORNERS_37, 12)).toMatchObject({ kind: "keys", span: 36 });
  });

  it("keeps a pad and a key apart when they share a note number", () => {
    const w = new EdgeWatcher();
    w.down(48, DRUM_CHANNEL, 9.9, false);
    w.up(48, KEYS); // the key's release is not the pad's
    // The pad is still down, so with the four keys that is five in the grab.
    expect(strike(w, CORNERS_49, 10)).toBeNull();
  });
});

describe("the pads' corners", () => {
  const onPads = (notes: number[]) => grab(notes, DRUM_CHANNEL);

  it("fires on the corners of a 4×4 bank (36, 39, 48, 51)", () => {
    expect(edgeGesture(onPads([36, 39, 48, 51]), false)).toBe("pads");
  });

  it("fires on either 2×8 arrangement — the Launchkey's pads are one of them", () => {
    expect(edgeGesture(onPads([36, 40, 47, 51]), false)).toBe("pads");
    expect(edgeGesture(onPads([36, 43, 44, 51]), false)).toBe("pads");
  });

  it("does not depend on where the middle corners are — only the bank's ends", () => {
    // Whatever the Launchkey's grid turns out to be, its corners include 36 and 51.
    expect(edgeGesture(onPads([36, 38, 49, 51]), false)).toBe("pads");
    expect(edgeGesture(onPads([36, 44, 45, 51]), false)).toBe("pads");
  });

  it("accepts any four held pads that include the bank's two ends — the price of not knowing the grid", () => {
    // Kick, snare, hat and ride all held down at once would fire it too. Pads
    // are struck and let go, so four held together is a grab, not a groove.
    expect(edgeGesture(onPads([36, 38, 42, 51]), false)).toBe("pads");
  });

  it("follows the bank when the pads are shifted", () => {
    expect(edgeGesture(onPads([52, 55, 64, 67]), false)).toBe("pads");
  });

  it("counts pad shapes from a pads lesson whatever the channel", () => {
    expect(edgeGesture(grab([36, 39, 48, 51], 0), true)).toBe("pads");
  });

  it("does not read a doubled minor triad on the keys as corner pads", () => {
    // C Eb C' Eb' is the 4×4's shape exactly — which is why pad shapes need pads.
    expect(edgeGesture(grab([60, 63, 72, 75], 0), false)).toBeNull();
  });

  it("is not narrowed by what is known about the keys", () => {
    expect(edgeGesture(onPads([36, 39, 48, 51]), false, SPAN_49)).toBe("pads");
  });

  it("does not fire on a groove", () => {
    expect(edgeGesture(onPads([36, 38, 42, 46]), false)).toBeNull(); // kick, snare, hats
    expect(edgeGesture(onPads([36, 39, 48]), false)).toBeNull();
    expect(edgeGesture(onPads([36, 40, 47, 50]), false)).toBeNull(); // 14 apart: not a bank
  });
});
