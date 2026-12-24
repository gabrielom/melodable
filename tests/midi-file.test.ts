import { describe, it, expect } from "vitest";
import { clipBars, parseMidiFile, midiToLesson, quartersPerBar } from "../src/engine/midi-file";
import { noteToPad } from "../src/engine/gm";

// ---- minimal Standard MIDI File writer, for building test fixtures ----

function vlq(n: number): number[] {
  const out = [n & 0x7f];
  n = Math.floor(n / 128);
  while (n > 0) {
    out.unshift((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  return out;
}

interface NoteSpec {
  tick: number;
  pitch: number;
  vel: number;
  channel?: number;
  dur?: number;
}

function buildSmf(opts: {
  ppq: number;
  tempoUs?: number;
  timeSig?: [number, number]; // [numerator, denominatorPow]  e.g. [4,2] = 4/4
  notes: NoteSpec[];
}): ArrayBuffer {
  const events: Array<{ tick: number; order: number; bytes: number[] }> = [];
  let order = 0;
  if (opts.tempoUs !== undefined) {
    const t = opts.tempoUs;
    events.push({ tick: 0, order: order++, bytes: [0xff, 0x51, 0x03, (t >> 16) & 0xff, (t >> 8) & 0xff, t & 0xff] });
  }
  if (opts.timeSig) {
    events.push({ tick: 0, order: order++, bytes: [0xff, 0x58, 0x04, opts.timeSig[0], opts.timeSig[1], 24, 8] });
  }
  for (const n of opts.notes) {
    const ch = n.channel ?? 0;
    const dur = n.dur ?? opts.ppq;
    events.push({ tick: n.tick, order: order++, bytes: [0x90 | ch, n.pitch, n.vel] });
    events.push({ tick: n.tick + dur, order: order++, bytes: [0x80 | ch, n.pitch, 0] });
  }
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const track: number[] = [];
  let last = 0;
  for (const ev of events) {
    track.push(...vlq(ev.tick - last));
    last = ev.tick;
    track.push(...ev.bytes);
  }
  track.push(0x00, 0xff, 0x2f, 0x00); // end of track

  const header = [
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1,
    (opts.ppq >> 8) & 0xff, opts.ppq & 0xff,
  ];
  const trkHead = [
    0x4d, 0x54, 0x72, 0x6b,
    (track.length >> 24) & 0xff, (track.length >> 16) & 0xff, (track.length >> 8) & 0xff, track.length & 0xff,
  ];
  return new Uint8Array([...header, ...trkHead, ...track]).buffer;
}

// ---- parser ----

describe("parseMidiFile", () => {
  it("reads ppq, tempo, and note ticks", () => {
    const buf = buildSmf({
      ppq: 480,
      tempoUs: 500000, // 120 bpm
      timeSig: [4, 2],
      notes: [
        { tick: 0, pitch: 36, vel: 100 },
        { tick: 480, pitch: 38, vel: 90 },
        { tick: 960, pitch: 36, vel: 100 },
        { tick: 1440, pitch: 38, vel: 90 },
      ],
    });
    const p = parseMidiFile(buf);
    expect(p.ppq).toBe(480);
    expect(p.bpm).toBe(120);
    expect(p.beatsPerBar).toBe(4);
    expect(p.notes.map((n) => n.tick)).toEqual([0, 480, 960, 1440]);
    expect(p.notes.map((n) => n.pitch)).toEqual([36, 38, 36, 38]);
    expect(p.notes[0].velocity).toBe(100);
  });

  it("derives bpm from the set-tempo meta", () => {
    const buf = buildSmf({ ppq: 96, tempoUs: 600000, notes: [{ tick: 0, pitch: 36, vel: 100 }] });
    expect(parseMidiFile(buf).bpm).toBe(100);
  });

  it("reads beats-per-bar from the time signature", () => {
    const buf = buildSmf({ ppq: 480, timeSig: [3, 2], notes: [{ tick: 0, pitch: 36, vel: 100 }] });
    expect(parseMidiFile(buf).beatsPerBar).toBe(3);
  });

  it("measures a bar in quarter notes, whatever the signature counts in", () => {
    const bar = (numer: number, denomPow: number) =>
      parseMidiFile(
        buildSmf({ ppq: 480, timeSig: [numer, denomPow], notes: [{ tick: 0, pitch: 60, vel: 100 }] }),
      ).beatsPerBar;
    expect(bar(6, 3)).toBe(3); // 6/8: three quarters, not two
    expect(bar(12, 3)).toBe(6); // 12/8
    expect(bar(2, 1)).toBe(4); // 2/2, cut time: four quarters, not two
    expect(bar(5, 2)).toBe(5);
  });

  it("keeps 4/4 when the signature says nothing usable", () => {
    const buf = buildSmf({ ppq: 480, timeSig: [0, 2], notes: [{ tick: 0, pitch: 60, vel: 100 }] });
    expect(parseMidiFile(buf).beatsPerBar).toBe(4);
  });

  it("ignores note-offs and zero-velocity note-ons", () => {
    const buf = buildSmf({ ppq: 480, notes: [{ tick: 0, pitch: 36, vel: 100, dur: 240 }] });
    // one note-on + one note-off in the file → exactly one recorded note
    expect(parseMidiFile(buf).notes).toHaveLength(1);
  });

  it("defaults to 120 bpm / 4-4 when the clip carries no meta", () => {
    const buf = buildSmf({ ppq: 480, notes: [{ tick: 0, pitch: 42, vel: 80 }] });
    const p = parseMidiFile(buf);
    expect(p.bpm).toBe(120);
    expect(p.beatsPerBar).toBe(4);
  });

  it("handles running status (note-on without a repeated status byte)", () => {
    // MThd + one track: two note-ons sharing the 0x90 status via running status
    const track = [
      0x00, 0x90, 0x24, 0x64, // t0: note on 36 vel 100
      0x81, 0x70, 0x24, 0x64, // +240: (running) note on 36 vel 100
      0x00, 0xff, 0x2f, 0x00, // end
    ];
    const bytes = [
      0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0, // MThd, ppq 480
      0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, track.length,
      ...track,
    ];
    const p = parseMidiFile(new Uint8Array(bytes).buffer);
    expect(p.notes).toHaveLength(2);
    expect(p.notes.every((n) => n.pitch === 36)).toBe(true);
    expect(p.notes[1].tick).toBe(240);
  });

  it("rejects a non-MIDI buffer", () => {
    const junk = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
    expect(() => parseMidiFile(junk)).toThrow(/MThd/);
  });

  /** A file of the given tracks, each a list of raw track bytes. */
  const smf = (ppq: number, ...tracks: number[][]): ArrayBuffer => {
    const bytes = [
      0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, (ppq >> 8) & 0xff, ppq & 0xff,
    ];
    for (const t of tracks) bytes.push(0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, t.length, ...t);
    return new Uint8Array(bytes).buffer;
  };

  it("carries running status across a meta event rather than taking the meta for it", () => {
    const track = [
      0x00, 0x90, 0x3c, 0x64, // t0: note on 60
      0x00, 0xff, 0x01, 0x02, 0x68, 0x69, // a text event, between two notes
      0x60, 0x3e, 0x64, // +96: (running, still 0x90) note on 62
      0x60, 0x3c, 0x00, // +96: (running) 60 off
      0x00, 0x3e, 0x00, // 62 off
      0x00, 0xff, 0x2f, 0x00,
    ];
    const p = parseMidiFile(smf(96, track));
    expect(p.notes.map((n) => [n.tick, n.pitch, n.durationTicks])).toEqual([
      [0, 60, 192],
      [96, 62, 96],
    ]);
  });

  it("does not let one track's note-off end a note another track left sounding", () => {
    // Track 1 strikes C4 and is cut off before its note-off. Track 2 plays
    // its own C4 later, on the same channel; ticks start again with it.
    const one = [0x00, 0x90, 0x3c, 0x64, 0x00, 0xff, 0x2f, 0x00];
    const two = [0x60, 0x90, 0x3c, 0x64, 0x60, 0x80, 0x3c, 0x00, 0x00, 0xff, 0x2f, 0x00];
    const p = parseMidiFile(smf(96, one, two));
    const byTrack = (t: number) => p.notes.find((n) => n.track === t)!;
    expect(byTrack(0).durationTicks).toBe(0); // never closed, and says so
    expect(byTrack(1).durationTicks).toBe(96);
  });

  it("says a file is cut short, when it is cut short after a delta time", () => {
    // One byte of track: a delta time and then nothing to apply it to.
    expect(() => parseMidiFile(smf(96, [0x00]))).toThrow(/Unexpected end/);
  });
});

describe("quartersPerBar", () => {
  it("counts a bar in quarter notes", () => {
    expect(quartersPerBar(4, 4)).toBe(4);
    expect(quartersPerBar(3, 4)).toBe(3);
    expect(quartersPerBar(6, 8)).toBe(3);
    expect(quartersPerBar(12, 8)).toBe(6);
    expect(quartersPerBar(2, 2)).toBe(4);
    expect(quartersPerBar(3, 2)).toBe(6);
    expect(quartersPerBar(4, 16)).toBe(1);
  });

  it("doubles a bar that is not a whole number of quarters until it is", () => {
    expect(quartersPerBar(7, 8)).toBe(7); // two bars of 7/8
    expect(quartersPerBar(9, 8)).toBe(9);
    expect(quartersPerBar(3, 8)).toBe(3); // two bars of 3/8
    expect(quartersPerBar(5, 16)).toBe(5); // four bars of 5/16
  });

  it("answers nothing for a signature that is not one", () => {
    expect(quartersPerBar(0, 4)).toBeNull();
    expect(quartersPerBar(4, 0)).toBeNull();
    expect(quartersPerBar(4, 2 ** 20)).toBeNull();
    expect(quartersPerBar(NaN, 4)).toBeNull();
  });
});

describe("clipBars", () => {
  it("covers the bar its last note starts in", () => {
    expect(clipBars([{ time: 0 }, { time: 6 }], 4)).toBe(2);
    expect(clipBars([{ time: 0 }, { time: 8 }], 4)).toBe(3); // on the bar line: a new bar
    expect(clipBars([{ time: 0 }], 4)).toBe(1);
  });

  it("covers a last bar that holds only the rest of a note tied into it", () => {
    // A four-bar loop: a line through bars 1 and 2, then a chord held for
    // bars 3 and 4. Counted by where notes start, it was three bars long and
    // came round a bar early.
    const notes = [
      { time: 0, duration: 1 },
      { time: 4, duration: 1 },
      { time: 8, duration: 8 },
    ];
    expect(clipBars(notes, 4)).toBe(4);
  });

  it("does not add a bar for a note let ring a little past its own", () => {
    // Released a beat after the bar line: that is a hand, not a fifth bar.
    expect(clipBars([{ time: 0, duration: 1 }, { time: 12, duration: 5 }], 4)).toBe(4);
    // Half a bar or more is music.
    expect(clipBars([{ time: 0, duration: 1 }, { time: 12, duration: 6 }], 4)).toBe(5);
  });

  it("reads the end on the clip's own grid", () => {
    // Played, not drawn: on the beat throughout, give or take. The last note
    // is struck a hair before the fifth bar line and belongs to the bar it
    // was aimed at.
    const played = [0, 1.01, 2, 2.99, 4, 5.02, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15.98].map(
      (time) => ({ time }),
    );
    expect(clipBars(played, 4)).toBe(5);
  });

  it("is what an import is measured by", () => {
    const PPQ = 96;
    const parsed = parseMidiFile(
      buildSmf({
        ppq: PPQ,
        timeSig: [4, 2],
        notes: [
          { tick: 0, pitch: 60, vel: 100, dur: PPQ * 4 },
          { tick: PPQ * 4, pitch: 64, vel: 100, dur: PPQ * 8 }, // tied through bar 3
        ],
      }),
    );
    expect(midiToLesson(parsed, "held.mid", { instrument: "piano" }).lesson.bars).toBe(3);
  });
});

// ---- lesson builder ----

describe("midiToLesson", () => {
  const backbeat = () =>
    parseMidiFile(
      buildSmf({
        ppq: 480,
        tempoUs: 500000,
        timeSig: [4, 2],
        notes: [
          { tick: 0, pitch: 36, vel: 100 },
          { tick: 480, pitch: 38, vel: 90 },
          { tick: 960, pitch: 36, vel: 100 },
          { tick: 1440, pitch: 38, vel: 90 },
        ],
      }),
    );

  it("builds a one-bar pad lesson at the clip's tempo", () => {
    const { lesson, analysis } = midiToLesson(backbeat(), "My Beat.mid");
    expect(lesson.instrument).toBe("pads");
    expect(lesson.source).toBe("midi-import");
    expect(lesson.name).toBe("My Beat");
    expect(lesson.bpm).toBe(120);
    expect(lesson.bars).toBe(1);
    expect(lesson.beatsPerBar).toBe(4);
    expect(lesson.notes.map((n) => n.time)).toEqual([0, 1, 2, 3]);
    expect(lesson.notes.map((n) => n.pitch)).toEqual([36, 38, 36, 38]);
    expect(analysis.looksLikeDrums).toBe(true);
    expect(analysis.noteCount).toBe(4);
  });

  it("lets the caller override the tempo", () => {
    const { lesson } = midiToLesson(backbeat(), "x.mid", { bpm: 95 });
    expect(lesson.bpm).toBe(95);
  });

  it("drops leading empty bars so the clip starts near beat 0", () => {
    const parsed = parseMidiFile(
      buildSmf({
        ppq: 480,
        timeSig: [4, 2],
        // notes live in the 2nd bar (beats 4..7)
        notes: [
          { tick: 1920, pitch: 36, vel: 100 },
          { tick: 2400, pitch: 38, vel: 100 },
        ],
      }),
    );
    const { lesson, analysis } = midiToLesson(parsed, "shifted.mid");
    expect(lesson.notes[0].time).toBe(0);
    expect(lesson.notes[1].time).toBe(1);
    expect(lesson.bars).toBe(1);
    // …and says how many, so a bar number the file's own way can be found.
    expect(analysis.leadBars).toBe(1);
  });

  it("drops no bar from a clip that starts on its first beat", () => {
    expect(midiToLesson(backbeat(), "b.mid").analysis.leadBars).toBe(0);
  });

  it("spans multiple bars when the clip is longer", () => {
    const parsed = parseMidiFile(
      buildSmf({
        ppq: 480,
        timeSig: [4, 2],
        notes: [
          { tick: 0, pitch: 36, vel: 100 },
          { tick: 480 * 6, pitch: 38, vel: 100 }, // beat 6 → needs 2 bars
        ],
      }),
    );
    expect(midiToLesson(parsed, "long.mid").lesson.bars).toBe(2);
  });

  it("routes every note to a real pad, remapping unknown percussion", () => {
    const parsed = parseMidiFile(
      buildSmf({
        ppq: 480,
        notes: [
          { tick: 0, pitch: 36, vel: 100 }, // known: kick
          { tick: 240, pitch: 99, vel: 100 }, // unknown percussion
          { tick: 480, pitch: 99, vel: 100 }, // same unknown → same pad
          { tick: 720, pitch: 105, vel: 100 }, // another unknown → different pad
        ],
      }),
    );
    const { lesson } = midiToLesson(parsed, "weird.mid", { instrument: "pads" });
    for (const n of lesson.notes) {
      expect(noteToPad(n.pitch), `pitch ${n.pitch}`).not.toBeNull();
    }
    const p99 = lesson.notes.filter((_, i) => [1, 2].includes(i)).map((n) => n.pitch);
    expect(p99[0]).toBe(p99[1]); // 99 mapped consistently
    // the two distinct unknowns land on different pads
    expect(noteToPad(lesson.notes[1].pitch)).not.toBe(noteToPad(lesson.notes[3].pitch));
  });

  it("auto-detects a melodic clip as a piano lesson, pitches untouched", () => {
    const parsed = parseMidiFile(
      buildSmf({
        ppq: 480,
        tempoUs: 500000,
        notes: [
          { tick: 0, pitch: 60, vel: 100 },
          { tick: 480, pitch: 64, vel: 100 },
          { tick: 960, pitch: 67, vel: 100 },
        ],
      }),
    );
    const { lesson, analysis } = midiToLesson(parsed, "melody.mid");
    expect(analysis.looksLikeDrums).toBe(false);
    expect(analysis.instrument).toBe("piano");
    expect(lesson.instrument).toBe("piano");
    // pitches pass straight through — no GM→pad remap
    expect(lesson.notes.map((n) => n.pitch)).toEqual([60, 64, 67]);
    expect(analysis.lanes).toEqual(["C4", "E4", "G4"]);
  });

  it("preserves simultaneous notes as a chord (same time, distinct pitches)", () => {
    const parsed = parseMidiFile(
      buildSmf({
        ppq: 480,
        notes: [
          { tick: 0, pitch: 60, vel: 100 },
          { tick: 0, pitch: 64, vel: 100 },
          { tick: 0, pitch: 67, vel: 100 },
        ],
      }),
    );
    const { lesson } = midiToLesson(parsed, "triad.mid", { instrument: "piano" });
    const atZero = lesson.notes.filter((n) => n.time === 0).map((n) => n.pitch);
    expect(atZero).toEqual([60, 64, 67]);
  });

  it("honours an explicit instrument override (drums → piano)", () => {
    const parsed = parseMidiFile(
      buildSmf({ ppq: 480, notes: [{ tick: 0, pitch: 36, vel: 100 }] }),
    );
    const asPiano = midiToLesson(parsed, "kick.mid", { instrument: "piano" });
    expect(asPiano.lesson.instrument).toBe("piano");
    expect(asPiano.lesson.notes[0].pitch).toBe(36); // kept, not remapped
  });

  it("throws on an empty clip", () => {
    const parsed = parseMidiFile(buildSmf({ ppq: 480, notes: [] }));
    expect(() => midiToLesson(parsed, "empty.mid")).toThrow(/No notes/);
  });
});

describe("pad mapping", () => {
  const clip = () =>
    buildSmf({
      ppq: 480,
      notes: [
        { tick: 0, pitch: 36, vel: 100 }, // kick
        { tick: 480, pitch: 38, vel: 100 }, // snare
        { tick: 960, pitch: 36, vel: 100 },
        { tick: 1440, pitch: 36, vel: 100 },
      ],
    });

  it("reports where each source pitch landed, busiest first", () => {
    const { analysis } = midiToLesson(parseMidiFile(clip()), "t", { instrument: "pads" });
    expect(analysis.mapping).toEqual([
      { pitch: 36, pad: noteToPad(36), count: 3 },
      { pitch: 38, pad: noteToPad(38), count: 1 },
    ]);
  });

  it("honours a reassignment, and says so in the mapping", () => {
    const parsed = parseMidiFile(clip());
    const to = 5; // some other pad
    const { lesson, analysis } = midiToLesson(parsed, "t", {
      instrument: "pads",
      padOverrides: { 36: to },
    });
    expect(analysis.mapping.find((m) => m.pitch === 36)!.pad).toBe(to);
    // and the lesson's own notes moved with it
    const lanes = new Set(lesson.notes.map((n) => noteToPad(n.pitch)));
    expect(lanes.has(to)).toBe(true);
    expect(lanes.has(noteToPad(36))).toBe(false);
  });

  it("has nothing to map for a piano import", () => {
    const { analysis } = midiToLesson(parseMidiFile(clip()), "t", { instrument: "piano" });
    expect(analysis.mapping).toEqual([]);
  });
});

describe("note durations", () => {
  const PPQ = 480;
  const clip = (notes: NoteSpec[]) => parseMidiFile(buildSmf({ ppq: PPQ, notes }));

  it("keeps note_off − note_on rather than throwing it away", () => {
    const p = clip([
      { tick: 0, pitch: 60, vel: 100, dur: PPQ * 2 },
      { tick: PPQ * 2, pitch: 62, vel: 100, dur: PPQ / 2 },
    ]);
    expect(p.notes.map((n) => n.durationTicks)).toEqual([PPQ * 2, PPQ / 2]);
  });

  it("converts them to beats on the lesson", () => {
    const p = clip([{ tick: 0, pitch: 60, vel: 100, dur: PPQ * 3 }]);
    const { lesson } = midiToLesson(p, "t", { instrument: "piano" });
    expect(lesson.notes[0].duration).toBe(3);
  });

  it("treats a note-on with velocity 0 as the note-off it is", () => {
    // note on at 0, then a *note-on* with velocity 0 at PPQ — the conventional
    // note-off, which the old parser ignored entirely.
    const bytes = [
      ...vlq(0), 0x90, 60, 100,
      ...vlq(PPQ), 0x90, 60, 0,
      ...vlq(0), 0xff, 0x2f, 0x00,
    ];
    const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (PPQ >> 8) & 0xff, PPQ & 0xff];
    const trk = [0x4d, 0x54, 0x72, 0x6b, (bytes.length >> 24) & 0xff, (bytes.length >> 16) & 0xff,
      (bytes.length >> 8) & 0xff, bytes.length & 0xff, ...bytes];
    const p = parseMidiFile(new Uint8Array([...header, ...trk]).buffer);
    expect(p.notes).toHaveLength(1);
    expect(p.notes[0].durationTicks).toBe(PPQ);
  });

  it("ends a note when its own pitch is struck again", () => {
    const p = clip([
      { tick: 0, pitch: 60, vel: 100, dur: PPQ * 8 },
      { tick: PPQ, pitch: 60, vel: 100, dur: PPQ },
    ]);
    // the first note stops where the second begins, not eight beats later
    expect(p.notes[0].durationTicks).toBe(PPQ);
  });

  it("leaves a note whose off never arrives at zero rather than guessing", () => {
    const bytes = [...vlq(0), 0x90, 60, 100, ...vlq(0), 0xff, 0x2f, 0x00];
    const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (PPQ >> 8) & 0xff, PPQ & 0xff];
    const trk = [0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, bytes.length, ...bytes];
    const p = parseMidiFile(new Uint8Array([...header, ...trk]).buffer);
    expect(p.notes[0].durationTicks).toBe(0);
  });

  it("gives pads no duration — a drum has decayed before you could let go", () => {
    const p = clip([{ tick: 0, pitch: 36, vel: 100, dur: PPQ * 4 }]);
    const { lesson } = midiToLesson(p, "t", { instrument: "pads" });
    expect(lesson.notes[0].duration).toBe(0);
  });
});

describe("MIDI chunk boundaries", () => {
  const smf = (bytes: number[], size = bytes.length) => new Uint8Array([
    77,84,104,100, 0,0,0,6, 0,0, 0,1, 1,224, 77,84,114,107, 0,0,0,size, ...bytes,
  ]).buffer;

  it("rejects truncated tracks and events that would borrow the next chunk's first byte", () => {
    expect(() => parseMidiFile(smf([0, 0x90, 60], 4))).toThrow(/end of MIDI/);
    expect(() => parseMidiFile(smf([0, 0x90, 60, 77, 84, 114, 107], 3))).toThrow(/end of MIDI/);
    expect(() => parseMidiFile(smf([0, 0xf0, 2, 1, 2], 4))).toThrow(/end of MIDI/);
  });

  // Whole events, and still not the file it says it is: both of these used
  // to import as a one-note clip.
  it("rejects a track shorter than it says, and a file with fewer tracks than it counts", () => {
    const note = [0, 0x90, 60, 100, 0x60, 0x80, 60, 0];
    expect(parseMidiFile(smf(note)).notes).toHaveLength(1);
    expect(() => parseMidiFile(smf(note, 12))).toThrow(/end of MIDI/);
    const twoCounted = smf(note);
    new Uint8Array(twoCounted)[11] = 2;
    expect(() => parseMidiFile(twoCounted)).toThrow(/end of MIDI/);
  });

  it("rejects overlong quantities and short headers", () => {
    expect(() => parseMidiFile(smf([0, 0xff, 1, 128, 128, 128, 128, 0]))).toThrow(/variable-length/);
    const file = smf([]);
    new Uint8Array(file)[7] = 5;
    expect(() => parseMidiFile(file)).toThrow(/header length/);
  });
});
