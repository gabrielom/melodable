/**
 * Standard MIDI File (SMF) import — the Ableton bridge.
 *
 * Workflow: in Ableton, drag a MIDI clip to the desktop (or right-click →
 * Export MIDI Clip), then import the `.mid` here. This module turns that file
 * into a gradable `Lesson` at the clip's own tempo.
 *
 * Pure TypeScript, no DOM: the caller supplies an `ArrayBuffer`. Handles
 * running status, tempo + time-signature meta, and bounds-checks throughout.
 * Drum clips route to pads, melodic clips to piano keys — auto-detected, and
 * overridable in the import dialog.
 */

import { clampTempo } from "./lesson-edit";
import type { InstrumentType, Lesson, NoteEvent } from "./types";
import { PADS, PAD_TO_NOTE, looksLikeDrums, noteToPad } from "./gm";
import { noteName } from "./pitch";
import { gridFor, momentsOf, snapLength, snapTo } from "./quantize";

export interface RawMidiNote {
  tick: number;
  pitch: number;
  velocity: number;
  channel: number;
  /** Which track of the file it came from, 0-based. */
  track: number;
  /**
   * `note_off_tick − note_on_tick`. The file already carries this and the
   * importer used to throw it away; a held note in the clip has to survive
   * into the lesson or the sustain judgement has nothing to grade.
   *
   * Zero for a note whose off never arrives: a clip that ends on a sounding
   * note. (A file cut short is not read at all.)
   */
  durationTicks: number;
}

export interface ParsedMidi {
  notes: RawMidiNote[];
  /** Pulses (ticks) per quarter note. */
  ppq: number;
  /** Tempo from the first set-tempo meta, or 120 if the clip carries none. */
  bpm: number;
  /** Quarter notes per bar from the first time-signature meta, else 4. */
  beatsPerBar: number;
}

/**
 * Quarter notes in a bar of `numer`/`denom`, or null for a signature that
 * says nothing usable.
 *
 * **A beat is a quarter note everywhere in this app** — a note's time is its
 * tick over the file's pulses per quarter — so a bar is as many quarters as
 * its signature holds, whatever the signature counts in: 6/8 is three, 12/8
 * six, 2/2 four. This read 6/8 as two and 2/2 as two, the beats a musician
 * taps, against times still measured in quarters: every bar line after the
 * first fell in the wrong place, the count-in was two thirds or half a bar,
 * and a salsa chart exported in cut time came out as twice as many bars of
 * half the length.
 *
 * A bar that is not a whole number of quarters — 7/8, 9/8, 3/8 — is doubled
 * until it is, so the bar lines drawn are every second (or fourth) one of
 * the real ones and still stand on real ones.
 *
 * **What this does not do** is count compound time in its own beats: a 6/8
 * bar is clicked and beamed as three quarters, like 3/4. Bars of the right
 * length are the part that cannot be done without; a dotted-quarter beat
 * would be a different beat for the whole engine.
 */
export function quartersPerBar(numer: number, denom: number): number | null {
  if (!(numer >= 1) || !(denom >= 1) || denom > 64) return null;
  let quarters = (numer * 4) / denom;
  for (let i = 0; i < 4 && !Number.isInteger(quarters); i++) quarters *= 2;
  return Number.isInteger(quarters) && quarters >= 1 ? quarters : null;
}

/**
 * How many bars a clip is: up to the bar line nearest the end of its last
 * note, and never short of a bar a note starts in.
 *
 * The file does not say. Live writes its end-of-track where the last note
 * stops, not where the clip does, so a clip's length is only what its notes
 * show — and this used to look at where they **start**. A clip whose last
 * bar holds only the rest of a note tied into it came out a bar short: a
 * four-bar loop imported as three, went round a bar early, and drifted a bar
 * against the set it was exported from on every pass.
 *
 * **The nearest bar line, not the next one.** A chord played and let ring
 * runs a little past its bar, and a release a beat late is not another bar
 * of music; a tail that fills half a bar or more is. Read on the clip's own
 * grid (`gridFor`), as everything else about its timing is, so a last note
 * struck a hair before a bar line counts in the bar it was aimed at.
 */
export function clipBars(
  notes: readonly { time: number; duration?: number }[],
  beatsPerBar: number,
): number {
  const grid = gridFor(momentsOf(notes));
  let lastOnset = 0;
  let lastEnd = 0;
  for (const n of notes) {
    const onset = snapTo(n.time, grid);
    lastOnset = Math.max(lastOnset, onset);
    lastEnd = Math.max(lastEnd, onset + snapLength(n.time, n.duration ?? 0, grid));
  }
  const started = Math.floor(lastOnset / beatsPerBar + 1e-6) + 1;
  const sounded = Math.round(lastEnd / beatsPerBar);
  return Math.max(1, started, sounded);
}

/**
 * Key for the open-note table. Channel and pitch together, because the same
 * pitch on two channels is two different notes.
 */
const openKey = (channel: number, pitch: number) => (channel << 8) | pitch;

/** End a sounding note at `tick`, if one is sounding. */
function closeNote(
  open: Map<number, RawMidiNote>,
  channel: number,
  pitch: number,
  tick: number,
): void {
  const k = openKey(channel, pitch);
  const note = open.get(k);
  if (!note) return;
  note.durationTicks = Math.max(0, tick - note.tick);
  open.delete(k);
}

/** Parse a Standard MIDI File. Throws a readable error on malformed input. */
export function parseMidiFile(buffer: ArrayBuffer): ParsedMidi {
  const dv = new DataView(buffer);
  let p = 0;

  let limit = dv.byteLength;
  const need = (n: number) => {
    if (p + n > limit) throw new Error("Unexpected end of MIDI data");
  };
  const u8 = () => {
    need(1);
    return dv.getUint8(p++);
  };
  const u16 = () => {
    need(2);
    const v = dv.getUint16(p);
    p += 2;
    return v;
  };
  const u32 = () => {
    need(4);
    const v = dv.getUint32(p);
    p += 4;
    return v;
  };
  const str = (n: number) => {
    need(n);
    let s = "";
    for (let i = 0; i < n; i++) s += String.fromCharCode(dv.getUint8(p++));
    return s;
  };
  const skip = (n: number) => {
    need(n);
    p += n;
  };
  const vlq = () => {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const b = u8();
      v = (v << 7) | (b & 0x7f);
      if (!(b & 0x80)) return v;
    }
    throw new Error("Invalid MIDI variable-length quantity");
  };

  if (str(4) !== "MThd") throw new Error("Not a MIDI file (missing MThd header)");
  const headerLen = u32();
  if (headerLen < 6) throw new Error("Invalid MIDI header length");
  need(headerLen);
  const headerEnd = p + headerLen;
  u16(); // format (0/1/2) — we merge all tracks either way
  const ntrks = u16();
  const division = u16();
  p = headerEnd; // tolerate a longer-than-6 header
  const ppq = division & 0x8000 ? 480 : division || 480; // SMPTE → sane fallback

  let tempoUs = 500000; // default 120 bpm
  let tempoSet = false;
  let beatsPerBar = 4;
  let timeSigSet = false;
  const notes: RawMidiNote[] = [];

  for (let t = 0; t < ntrks; t++) {
    if (str(4) !== "MTrk") throw new Error("Bad track header (missing MTrk)");
    const len = u32();
    need(len);
    limit = p + len; // A partial event cannot consume the following track header.
    let tick = 0;
    let running = 0;
    // Notes still sounding, so a note-off can date the one it belongs to.
    // Per track: ticks start again with each one, so a note a track never
    // closed must not be "ended" by a note-off in the next.
    const open = new Map<number, RawMidiNote>();

    while (p < limit) {
      tick += vlq();
      need(1);
      let status = dv.getUint8(p);
      if (status & 0x80) {
        p++;
        // Running status is a channel message's to leave behind. A meta or
        // sysex event is not one: taking it for the running status read the
        // next event's data bytes as a meta event and lost the rest of the
        // track, in a file that carries its status across one.
        if (status < 0xf0) running = status;
      } else {
        status = running; // running status: reuse last, data byte stays
      }
      const hi = status & 0xf0;
      const channel = status & 0x0f;

      if (status === 0xff) {
        // meta event
        const meta = u8();
        const l = vlq();
        if (meta === 0x51 && l === 3) {
          const a = u8();
          const b = u8();
          const c = u8();
          if (!tempoSet) {
            tempoUs = (a << 16) | (b << 8) | c;
            tempoSet = true;
          }
        } else if (meta === 0x58 && l >= 2) {
          const numer = u8();
          const denomPow = u8();
          skip(l - 2);
          if (!timeSigSet) {
            beatsPerBar = quartersPerBar(numer, 2 ** denomPow) ?? beatsPerBar;
            timeSigSet = true;
          }
        } else {
          skip(l);
        }
      } else if (status === 0xf0 || status === 0xf7) {
        // sysex — skip
        const l = vlq();
        skip(l);
      } else if (hi === 0x90 || hi === 0x80) {
        const pitch = u8();
        const vel = u8();
        // A note-on with velocity 0 is the conventional note-off.
        if (hi === 0x90 && vel > 0) {
          const note: RawMidiNote = { tick, pitch, velocity: vel, channel, track: t, durationTicks: 0 };
          // Re-striking a pitch that is still sounding ends the first one
          // here; a key cannot be held twice at once.
          closeNote(open, channel, pitch, tick);
          open.set(openKey(channel, pitch), note);
          notes.push(note);
        } else {
          closeNote(open, channel, pitch, tick);
        }
      } else if (hi === 0xa0 || hi === 0xb0 || hi === 0xe0) {
        u8();
        u8();
      } else if (hi === 0xc0 || hi === 0xd0) {
        u8();
      } else {
        // Unrecognized status with no running context — stop this track
        // rather than risk an unbounded loop on garbage.
        break;
      }
    }
    p = limit;
    limit = dv.byteLength;
  }

  notes.sort((a, b) => a.tick - b.tick);
  const bpm = Math.round(60000000 / tempoUs);
  return { notes, ppq, bpm, beatsPerBar };
}

/** A part of a file: the track and channel a note came from. */
const partOf = (n: RawMidiNote) => n.track * 16 + n.channel;

/**
 * The hand each part of a piano file is played by, when the file says so:
 * exactly two parts with notes in them — two tracks, or two channels on one —
 * the one sitting higher on average on the right. Anything else (one part, or three that
 * might be melody, chords and bass) says nothing about hands, and the notes
 * are left for the staff's split to place.
 */
export function statedHands(notes: readonly RawMidiNote[]): Map<number, "R" | "L"> | null {
  const parts = new Map<number, number[]>();
  for (const n of notes) {
    const k = partOf(n);
    const at = parts.get(k);
    if (at) at.push(n.pitch);
    else parts.set(k, [n.pitch]);
  }
  if (parts.size !== 2) return null;
  // The mean, so a hand that crosses over now and then still reads as itself.
  const mean = (ps: number[]) => ps.reduce((t, p) => t + p, 0) / ps.length;
  const [[a, pa], [b, pb]] = [...parts.entries()];
  const aHigher = mean(pa) >= mean(pb);
  return new Map([
    [a, aHigher ? "R" : "L"],
    [b, aHigher ? "L" : "R"],
  ]);
}

export interface MidiAnalysis {
  /** The instrument the lesson was built for (chosen or auto-detected). */
  instrument: InstrumentType;
  bpm: number;
  bars: number;
  beatsPerBar: number;
  /**
   * Empty bars left off the start of the file: the lesson's first bar is the
   * file's bar `leadBars + 1`. A song file counts bars the way the file
   * does, so it needs to know.
   */
  leadBars: number;
  noteCount: number;
  /** True if the clip reads as a drum part (channel 10 or GM-drum majority). */
  looksLikeDrums: boolean;
  /** Distinct pad or key names the generated lesson uses, for the preview. */
  lanes: string[];
  /**
   * Where each source pitch ended up, for the import dialog's mapping table.
   * Pads only — piano keeps the pitch, so there is nothing to reassign.
   * Sorted by how often the pitch occurs, so the busiest rows come first.
   */
  mapping: Array<{ pitch: number; pad: number; count: number }>;
}

// Pads to fall back to for percussion the GM map doesn't recognize, in a
// visually spread order. Filtered against pads the clip already uses.
const SPARE_PADS = [6, 7, 9, 10, 4, 5, 11, 3, 2, 1, 0, 8, 15, 14, 13, 12];

/**
 * Build a pad lesson from parsed MIDI. Notes route to pads via `GM_TO_PAD`;
 * pitches the map doesn't know are assigned round-robin to spare pads (kept
 * consistent per original pitch) so nothing is silently dropped.
 */
export function midiToLesson(
  parsed: ParsedMidi,
  name: string,
  opts: {
    bpm?: number;
    instrument?: InstrumentType;
    /**
     * Source pitch -> pad index, overriding where the GM map would put it.
     * The import dialog's mapping table writes these when you reassign a row.
     */
    padOverrides?: Readonly<Record<number, number>>;
  } = {},
): { lesson: Lesson; analysis: MidiAnalysis } {
  if (parsed.notes.length === 0) throw new Error("No notes found in this MIDI clip");

  const beatsPerBar = parsed.beatsPerBar || 4;
  const raw = parsed.notes;

  // Drop leading empty bars so the clip starts on a downbeat near 0.
  let minBeat = Infinity;
  for (const n of raw) minBeat = Math.min(minBeat, n.tick / parsed.ppq);
  const shift = Math.floor(minBeat / beatsPerBar) * beatsPerBar;

  const isDrums = looksLikeDrums(
    parsed.notes.map((n) => n.pitch),
    parsed.notes.some((n) => n.channel === 9) ? 9 : undefined,
  );
  const instrument: InstrumentType = opts.instrument ?? (isDrums ? "pads" : "piano");

  // For pads, route pitches to pad lanes and place unknown percussion on spare
  // pads (consistent per pitch). For piano the pitch is used directly.
  const usedPads = new Set<number>();
  const counts = new Map<number, number>();
  if (instrument === "pads") {
    for (const { pitch } of raw) {
      counts.set(pitch, (counts.get(pitch) ?? 0) + 1);
      const pad = noteToPad(pitch);
      if (pad !== null) usedPads.add(pad);
    }
  }
  const spares = SPARE_PADS.filter((p) => !usedPads.has(p));
  const remap = new Map<number, number>();
  let spareI = 0;
  const overrides = opts.padOverrides ?? {};
  const padPitchFor = (pitch: number): number => {
    // A reassignment from the dialog wins over anything the map would do.
    const forced = overrides[pitch];
    if (forced !== undefined) return PAD_TO_NOTE[forced] ?? pitch;
    if (noteToPad(pitch) !== null) return pitch;
    if (!remap.has(pitch)) {
      const pad = spares.length ? spares[spareI++ % spares.length] : 12;
      remap.set(pitch, PAD_TO_NOTE[pad] ?? 36);
    }
    return remap.get(pitch)!;
  };

  // A piano clip that kept its hands apart says which is which, and its notes
  // carry it, so a song part's one-hand steps follow the file, not a guess.
  const hands = instrument === "piano" ? statedHands(parsed.notes) : null;

  const notes: NoteEvent[] = raw
    .map((n) => ({
      ...(hands ? { hand: hands.get(partOf(n)) } : {}),
      time: Number((n.tick / parsed.ppq - shift).toFixed(4)),
      pitch: instrument === "pads" ? padPitchFor(n.pitch) : n.pitch,
      // Pads are struck, not held: a drum has already decayed by the time you
      // could let go of the pad, so a sustain judgement there would grade
      // something the instrument cannot do. Piano keeps what the clip wrote.
      duration:
        instrument === "pads" ? 0 : Number((n.durationTicks / parsed.ppq).toFixed(4)),
    }))
    .sort((a, b) => a.time - b.time || a.pitch - b.pitch);

  const bars = clipBars(notes, beatsPerBar);

  const lanes =
    instrument === "pads"
      ? [...new Set(notes.map((n) => noteToPad(n.pitch)))]
          .filter((p): p is number => p !== null)
          .sort((a, b) => a - b)
          .map((p) => PADS[p].name)
      : [...new Set(notes.map((n) => n.pitch))].sort((a, b) => a - b).map(noteName);

  // Where each source pitch landed, busiest first — the dialog's table.
  const mapping =
    instrument === "pads"
      ? [...counts.entries()]
          .map(([pitch, count]) => ({
            pitch,
            pad: noteToPad(padPitchFor(pitch)) ?? 12,
            count,
          }))
          .sort((a, b) => b.count - a.count || a.pitch - b.pitch)
      : [];

  const cleanName = name.replace(/\.(mid|midi)$/i, "").slice(0, 40).trim() || "Imported clip";
  const bpm = clampTempo(opts.bpm ?? parsed.bpm ?? 120);
  const lesson: Lesson = {
    id: `import-${Date.now()}-${Math.floor(Math.random() * 1e4)}`,
    name: cleanName,
    instrument,
    bpm,
    bars,
    beatsPerBar,
    notes,
    source: "midi-import",
    hint:
      instrument === "piano"
        ? "Imported clip — play the melody in time."
        : "Imported clip — play your own part in time.",
  };

  const analysis: MidiAnalysis = {
    instrument,
    bpm,
    bars,
    beatsPerBar,
    leadBars: shift / beatsPerBar,
    noteCount: notes.length,
    looksLikeDrums: isDrums,
    lanes,
    mapping,
  };

  return { lesson, analysis };
}
