import { noteName } from "@/engine/pitch";
import { SUSTAIN_CC } from "@/engine/pedal";

/** One row in the MIDI monitor. Lives outside the SFC because
 *  `<script setup>` blocks cannot export types. */
export interface LogRow {
  id: number;
  kind: string;
  note: number;
  velocity: number;
  channel: number;
  /** milliseconds since the previous message */
  delta: number;
  source: "hardware" | "daw" | "keyboard" | "click";
  /** A notice rather than a message — drawn across the row in place of the
   *  note, velocity and channel columns. */
  text?: string;
}

/** What a message `kind` calls "other" is, read off its status byte. */
export function otherKind(status: number): string {
  switch (status & 0xf0) {
    case 0xa0: return "poly at";
    case 0xc0: return "program";
    case 0xd0: return "pressure";
    case 0xe0: return "bend";
    default: return `0x${status.toString(16).padStart(2, "0")}`;
  }
}

/**
 * What the monitor writes beside a row's number. A note's name only where the
 * number is a key: a controller numbered 64 is not the E above middle C, which
 * is what the sustain pedal's rows used to say. The pedal itself is named,
 * being the one controller the trainer reads.
 */
export function numberLabel(kind: string, n: number): string {
  if (kind === "noteon" || kind === "noteoff" || kind === "gesture" || kind === "poly at") {
    return noteName(n);
  }
  return kind === "cc" && n === SUSTAIN_CC ? "sustain" : "";
}
