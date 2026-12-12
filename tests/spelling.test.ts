import { describe, expect, it } from "vitest";
import { nameOf } from "@/engine/notation";
import { commonSpellings, spellNotes, type SpelledNote } from "@/engine/spelling";

/**
 * Written to be read like music: a bar is a few `at(beat, length, [pitches])`
 * and the answer is the names the notes come out under, in the order given.
 * Pitches are MIDI numbers with their usual name beside them; the name in the
 * comment is the question, not the answer.
 */
const at = (beat: number, written: number, pitches: number[], hand?: string): SpelledNote[] =>
  pitches.map((lane) => ({ lane, beat, written, hand }));

/** How a pattern is written: "Ab", "G#", "B" — one name per note, in order. */
function names(notes: SpelledNote[], fifths = 0, beatsPerBar = 4): string[] {
  return spellNotes(notes, fifths, beatsPerBar).map((s) => nameOf(s));
}

// Pitches used below, so the bars can be read.
const [C3, E3, F3, G3, Ab3, A3, B3] = [48, 52, 53, 55, 56, 57, 59];
const [C4, Cs4, D4, Eb4, E4, F4, Fs4, G4, Ab4, A4, Bb4, B4] = [60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71];
const [C5, Cs5, D5, Ds5, E5] = [72, 73, 74, 75, 76];

describe("spellNotes: the harmony of the bar", () => {
  it("leaves a note of the key alone", () => {
    expect(names(at(0, 1, [C4, E4, G4]))).toEqual(["C", "E", "G"]);
    // Three flats: E♭, A♭ and B♭ are the key's own.
    expect(names(at(0, 1, [Eb4, Ab4, Bb4]), -3)).toEqual(["Eb", "Ab", "Bb"]);
  });

  it("writes one key as A♭ in F minor and G♯ in E major", () => {
    expect(names(at(0, 4, [F3, Ab3, C4]))).toEqual(["F", "Ab", "C"]);
    expect(names(at(0, 4, [E3, Ab3, B3]))).toEqual(["E", "G#", "B"]);
  });

  it("decides bar by bar: the two can follow each other", () => {
    const bars = [...at(0, 4, [E3, Ab3, B3]), ...at(4, 4, [F3, Ab3, C4])];
    expect(names(bars)).toEqual(["E", "G#", "B", "F", "Ab", "C"]);
  });

  it("names the usual chords from outside C major as they are printed", () => {
    expect(names(at(0, 4, [C4, E4, G4, Bb4]))).toEqual(["C", "E", "G", "Bb"]); // C7
    expect(names(at(0, 4, [A3, Cs4, E4, G4]))).toEqual(["A", "C#", "E", "G"]); // A7
    expect(names(at(0, 4, [D4, Fs4, A4, C5]))).toEqual(["D", "F#", "A", "C"]); // D7
    expect(names(at(0, 4, [C4, Eb4, G4]))).toEqual(["C", "Eb", "G"]); // C minor
    expect(names(at(0, 4, [Ab3, C4, Eb4]))).toEqual(["Ab", "C", "Eb"]); // A♭ major
    expect(names(at(0, 4, [B3, Ds5 - 12, Fs4]))).toEqual(["B", "D#", "F#"]); // B major
  });

  it("names several at once: the prelude's C♯ and B♭ in one bar", () => {
    // Bach, Prelude in C, bar 12: G B♭ E G C♯ — an A7 with its ninth below.
    const bar = [G3, Bb4 - 12, E4, G4, Cs5].flatMap((p, i) => at(i * 0.5, 0.5, [p]));
    expect(names(bar)).toEqual(["G", "Bb", "E", "G", "C#"]);
    // Bar 22: F♯ C A C E♭ — the diminished seventh on F♯.
    const dim = [Fs4 - 24, C3, A3, C4, Eb4].flatMap((p, i) => at(i * 0.5, 0.5, [p]));
    expect(names(dim)).toEqual(["F#", "C", "A", "C", "Eb"]);
  });

  it("keeps the leading note of a minor key", () => {
    // Three flats, a G chord: G B♮ D, never C♭.
    expect(names(at(0, 2, [G3, B3, D4]), -3)).toEqual(["G", "B", "D"]);
    // And with its seventh, the bar the Lavoe montuno turns on.
    expect(names(at(0, 2, [G3, B3, D4, F4]), -3)).toEqual(["G", "B", "D", "F"]);
    // One flat, an A chord: C♯.
    expect(names(at(0, 2, [A3, Cs4, E4]), -1)).toEqual(["A", "C#", "E"]);
  });

  it("gives both hands of a bar one name for one key", () => {
    // The left hand holds F minor; the right hand's A♭ is the same A♭.
    const bar = [...at(0, 4, [F3 - 12, Ab3 - 12, C3], "L"), ...at(0, 2, [C5], "R"), ...at(2, 2, [Ab4], "R")];
    expect(names(bar)).toEqual(["F", "Ab", "C", "C", "Ab"]);
  });

  it("hears a note that is still sounding from the bar before", () => {
    // F minor held across the barline; an A♭ struck alone in the next bar
    // would be anyone's guess, and is not, because the chord is still there.
    const held = at(0, 8, [F3, Ab3, C4], "L");
    expect(names([...held, ...at(4, 1, [Ab4], "R")])).toEqual(["F", "Ab", "C", "Ab"]);
    // Alone it takes the key's habit, which for this key is G♯.
    expect(names(at(4, 1, [Ab4], "R"))).toEqual(["G#"]);
    // And a chord that stopped at the barline is not sounding: reaching the
    // line is not being in the bar.
    const stopped = at(0, 4, [F3, Ab3, C4], "L");
    expect(names([...stopped, ...at(4, 1, [Ab4], "R")])).toEqual(["F", "Ab", "C", "G#"]);
  });

  it("falls back on the key's habit when a bar says nothing", () => {
    // C major, one note to a bar: ♯1 ♭3 ♯4 ♯5 ♭7.
    const lone = [Cs4, Eb4, Fs4, Ab4, Bb4].flatMap((p, i) => at(i * 4, 1, [p]));
    expect(names(lone)).toEqual(["C#", "Eb", "F#", "G#", "Bb"]);
  });
});

describe("spellNotes: a note that leads up", () => {
  it("writes the lower neighbour as a leading note: Für Elise", () => {
    // E D♯ E D♯ E B D C | A — in semiquavers; harmony alone leans to E♭.
    const line = [E5, Ds5, E5, Ds5, E5, B4, D5, C5].flatMap((p, i) => at(i * 0.5, 0.5, [p]));
    expect(names([...line, ...at(4, 2, [A4])])).toEqual(["E", "D#", "E", "D#", "E", "B", "D", "C", "A"]);
  });

  it("writes the approach from below as one, against a bar that is all C major", () => {
    // D D♯ E C over a C chord: the Entertainer's first four notes.
    const bar = [
      ...at(0, 4, [C3, E3, G3], "L"),
      ...at(0, 0.5, [D4], "R"),
      ...at(0.5, 0.5, [Eb4], "R"),
      ...at(1, 1, [E4], "R"),
      ...at(2, 2, [C5], "R"),
    ];
    expect(names(bar).slice(3)).toEqual(["D", "D#", "E", "C"]);
  });

  it("follows it through an inner note and in octaves: Epona's Song", () => {
    // D major. F♯ F♮ F♯ in octaves over G and B, an A struck under the F.
    const bar = [
      ...at(0, 3, [G3 - 12, B3 - 12], "L"),
      ...at(0, 1, [Fs4, Fs4 + 12], "R"),
      ...at(1, 1, [F4, F4 + 12], "R"),
      ...at(1.5, 0.5, [A3], "R"),
      ...at(2, 1, [Fs4, Fs4 + 12], "R"),
    ];
    expect(names(bar, 2, 3).slice(2)).toEqual(["F#", "F#", "E#", "E#", "A", "F#", "F#"]);
  });

  it("goes on past the same note struck again", () => {
    // D♯ D♯ D♯ E: the first two lead there as much as the last.
    const line = [Eb4, Eb4, Eb4, E4].flatMap((p, i) => at(i, 1, [p]));
    expect(names(line)).toEqual(["D#", "D#", "D#", "E"]);
  });

  it("is not fooled by a leap, or by a beat of silence", () => {
    // Over the same C chord, where the bar itself says E♭.
    const chord = at(0, 4, [C3, E3, G3], "L");
    // E♭ then G: nothing led anywhere.
    const leap = [...at(0, 1, [Eb4], "R"), ...at(1, 1, [G4], "R")];
    expect(names([...chord, ...leap]).slice(3)).toEqual(["Eb", "G"]);
    // E♭, two beats of nothing, E: too late to have been a leading note.
    const late = [...at(0, 0.5, [Eb4], "R"), ...at(2.5, 1, [E4], "R")];
    expect(names([...chord, ...late]).slice(3)).toEqual(["Eb", "E"]);
    // Straight on, it is one.
    const straight = [...at(0, 0.5, [Eb4], "R"), ...at(0.5, 1, [E4], "R")];
    expect(names([...chord, ...straight]).slice(3)).toEqual(["D#", "E"]);
  });

  it("needs no rule for a semitone alone: the nearer name is the step", () => {
    // Two notes and nothing else. D♯ and E are five fifths apart, E♭ and E
    // seven, so the bar is more compact written as a step — which is the line
    // of fifths saying what "sharps going up" says.
    expect(names([...at(0, 1, [Eb4]), ...at(3, 1, [E4])])).toEqual(["D#", "E"]);
  });

  it("leaves a chord its own third when the chord turns major", () => {
    // C minor to C major, and F minor to F major: the outer notes are struck
    // again and only the third slides. That is a chord changing colour.
    const cm = [...at(0, 2, [C4, Eb4, G4]), ...at(2, 2, [C4, E4, G4])];
    expect(names(cm)).toEqual(["C", "Eb", "G", "C", "E", "G"]);
    const fm = [...at(0, 2, [F3, Ab3, C4]), ...at(2, 2, [F3, A3, C4])];
    expect(names(fm)).toEqual(["F", "Ab", "C", "F", "A", "C"]);
  });

  it("keeps a chord's third when its arpeggio runs straight into the major one", () => {
    // F A♭ C A♭ | A: the last A♭ does lead up, and the one before it is the
    // chord's. A bar gives a key one name, and the chord's is the one kept.
    const line = [F3, Ab3, C4, Ab3, A3].flatMap((p, i) => at(i, 1, [p]));
    expect(names(line)).toEqual(["F", "Ab", "C", "Ab", "A"]);
  });

  it("leaves a diminished seventh its seventh, as Bach does", () => {
    // Prelude in C, bars 28 and 29: G E♭ A C F♯ over the pedal, then G E G C
    // E. The E♭ goes *up* to E, and is still the seventh of F♯ A C E♭.
    const bars = [
      ...at(0, 4, [G3 - 12, Eb4 - 12, A3, C4, Fs4]),
      ...at(4, 4, [G3 - 12, E3, G3, C4, E4]),
    ];
    expect(names(bars).slice(0, 5)).toEqual(["G", "Eb", "A", "C", "F#"]);
  });

  it("follows the line within a hand, not across them", () => {
    // The right hand's E♭ is followed by the *left* hand's E: no line there.
    const bar = [...at(0, 1, [Eb4 + 12], "R"), ...at(1, 1, [E4], "L"), ...at(1, 1, [G4 + 12], "R")];
    expect(names(bar)[0]).toBe("Eb");
  });
});

describe("spellNotes: a note that falls", () => {
  it("keeps the minor's leading note down the line cliché", () => {
    // A minor: the bass walks A, G♯, G♮, F♯ under the chord. G♯ steps down
    // to G and is still G♯ — nobody has ever written this A♭.
    const bass = [A3 - 12, Ab3 - 12, G3 - 12, Fs4 - 24].flatMap((p, i) => at(i * 2, 2, [p], "L"));
    const chords = [0, 2, 4, 6].flatMap((b) => at(b, 2, [A3, C4, E4], "R"));
    expect(names([...bass, ...chords]).slice(0, 4)).toEqual(["A", "G#", "G", "F#"]);
  });

  it("keeps a dominant's third when the next chord takes it back", () => {
    // E major to E minor in C; G to B♭ in three flats.
    const e = [...at(0, 2, [E3, Ab3, B3]), ...at(2, 2, [E3, G3, B3])];
    expect(names(e)).toEqual(["E", "G#", "B", "E", "G", "B"]);
    const g = [...at(0, 2, [G3, B3, D4]), ...at(2, 2, [F3, Bb4 - 12, D4])];
    expect(names(g, -3)).toEqual(["G", "B", "D", "F", "Bb", "D"]);
  });

  it("lets where it goes settle a diminished seventh, which nothing else can", () => {
    // B D F and the key between G and A. Falling to G it is A♭ (vii°7 of C,
    // the prelude's bar 14); rising to A it is G♯ (vii°7 of A minor).
    const chord = at(0, 4, [B3, D4, F4, Ab4]);
    expect(names([...chord, ...at(4, 4, [C4, E4, G4])])[3]).toBe("Ab");
    expect(names([...chord, ...at(4, 4, [A3, C4, E4, A4])])[3]).toBe("G#");
  });

  it("hears a rise through a chord that stays: C, C augmented, C6", () => {
    // The fifth climbs G, G♯, A while C and E are struck again. Not a line —
    // the chord stayed — but where the note goes still says which it is, and
    // has to say it over the G in the same bar, which leans the other way.
    const chords = [G4, Ab4, A4].flatMap((top, i) => at(i * 2, 2, [C4, E4, top]));
    expect(names(chords)).toEqual(["C", "E", "G", "C", "E", "G#", "C", "E", "A"]);
  });

  it("writes a falling passing note flat where the key has no opinion", () => {
    // A A♭ G over nothing: ♯5 and ♭6 are equally far from C major.
    const line = [A4, Ab4, G4].flatMap((p, i) => at(i, 1, [p]));
    expect(names(line)).toEqual(["A", "Ab", "G"]);
  });
});

describe("spellNotes: the edges", () => {
  it("answers for an empty pattern and for one with nothing to decide", () => {
    expect(spellNotes([], 0, 4)).toEqual([]);
    expect(names(at(0, 0, [C4, D4, E4]))).toEqual(["C", "D", "E"]);
  });

  it("counts a note with no length, so a pad-like clip is still read", () => {
    // No lengths at all: an E chord's G♯ is still a G♯.
    expect(names(at(0, 0, [E3, Ab3, B3]))).toEqual(["E", "G#", "B"]);
  });

  it("never writes a double sharp or flat, whatever the key", () => {
    for (let fifths = -7; fifths <= 7; fifths++) {
      const all = Array.from({ length: 24 }, (_, i) => at(i * 0.5, 0.5, [48 + i])).flat();
      for (const s of spellNotes(all, fifths, 4)) expect(Math.abs(s.alter)).toBeLessThanOrEqual(1);
    }
  });

  it("gives back the pitch it was given, on every line it chooses", () => {
    // Round trip over a chromatic scale in every key, both directions.
    const semitone = [0, 2, 4, 5, 7, 9, 11];
    for (let fifths = -7; fifths <= 7; fifths++) {
      const up = Array.from({ length: 25 }, (_, i) => at(i, 1, [48 + i])).flat();
      const down = Array.from({ length: 25 }, (_, i) => at(i, 1, [72 - i])).flat();
      for (const notes of [up, down]) {
        spellNotes(notes, fifths, 4).forEach((s, i) => {
          const diatonic = s.step + 30;
          const letter = ((diatonic % 7) + 7) % 7;
          const octave = Math.floor(diatonic / 7);
          expect((octave + 1) * 12 + semitone[letter] + s.alter).toBe(notes[i].lane);
        });
      }
    }
  });

  it("writes a rising chromatic scale with sharps", () => {
    const up = Array.from({ length: 13 }, (_, i) => at(i, 1, [C4 + i])).flat();
    expect(names(up)).toEqual(["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B", "C"]);
  });
});

describe("commonSpellings: one name for a key", () => {
  /** The keys a pattern uses, each under the one name it gets: "Ab3 Ab4 C4". */
  function keys(notes: SpelledNote[], fifths = 0): string {
    const common = commonSpellings(notes, spellNotes(notes, fifths, 4));
    return [...common]
      .sort((a, b) => a[0] - b[0])
      .map(([, s]) => nameOf(s, true))
      .join(" ");
  }

  it("names a key the way the music writes it", () => {
    expect(keys(at(0, 4, [F3, Ab3, C4]))).toBe("F3 Ab3 C4");
    expect(keys(at(0, 4, [E3, Ab3, B3]))).toBe("E3 G#3 B3");
  });

  it("takes the commoner writing when the music has both", () => {
    // Two bars of F minor and one of E major: the key is an A♭ twice and a
    // G♯ once, and a key has one name.
    const bars = [
      ...at(0, 4, [F3, Ab3, C4]),
      ...at(4, 4, [F3, Ab3, C4]),
      ...at(8, 4, [E3, Ab3, B3]),
    ];
    expect(names(bars).filter((n) => n === "Ab" || n === "G#")).toEqual(["Ab", "Ab", "G#"]);
    expect(keys(bars)).toBe("E3 F3 Ab3 B3 C4");
  });

  it("counts every octave together, so one note has one name up the keyboard", () => {
    // The low key is G♯ in its one bar of E major; the same note an octave up
    // is A♭ in three bars of F minor. Both keys are A♭.
    const bars = [
      ...at(0, 4, [E3, Ab3, B3]),
      ...at(4, 4, [F4, Ab4, C5]),
      ...at(8, 4, [F4, Ab4, C5]),
      ...at(12, 4, [F4, Ab4, C5]),
    ];
    expect(keys(bars)).toBe("E3 Ab3 B3 F4 Ab4 C5");
  });

  it("keeps the earlier writing on a tie", () => {
    const bars = [...at(0, 4, [E3, Ab3, B3]), ...at(4, 4, [F3, Ab3, C4])];
    expect(keys(bars)).toBe("E3 F3 G#3 B3 C4");
  });

  it("has nothing to say about no notes", () => {
    expect(commonSpellings([], []).size).toBe(0);
  });
});
