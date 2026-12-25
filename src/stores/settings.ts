import { defineStore } from "pinia";
import { reactive, ref, watch, type Ref } from "vue";
import type { Theme } from "@/engine/theme";
import { clampLatency } from "@/engine/calibration";
import { authoredKey } from "@/engine/lesson-edit";
import { persistGet, persistSet } from "./persist";

/**
 * Where the instrument sound comes from when you strike a pad/key.
 * - "internal": Melodable's own Web Audio synth.
 * - "external": silence — your controller is routed through a DAW (Ableton)
 *   which makes the sound; Melodable only tracks visuals and accuracy.
 */
export type SoundOutput = "internal" | "external";

/** Physical arrangement of the 16 pads on the player's controller. */
export type PadLayout = "4x4" | "2x8";

/** Which way the notes travel: down to a hit line, or right-to-left to it. */
export type LaneOrientation = "vertical" | "horizontal";

/**
 * How the run is drawn: the falling-note roll, or real notation on a staff
 * (handoff 10 §1) — scrolling, or laid out as printed pages (turn 12). Sheet
 * and page are horizontal only and piano only — a treble staff and a keyboard
 * cannot say anything about a drum pad.
 */
export type LaneMode = "roll" | "sheet" | "page";

/**
 * How notation is spaced along a line (turn 13): by time, a beat the same
 * width all along, so a playhead at a steady speed finds each note where its
 * beat is; or as printed, each note given the room an engraver gives it and
 * the playhead keeping pace with the notes instead.
 *
 * Kept for each view of its own (13q question 4): a page is read for the
 * whole song at a glance and the staff to play along note by note. Only the
 * page can be printed so far — the sheet comes after the user has tried it —
 * so the page's is the one setting there is.
 */
export type Spacing = "time" | "printed";

/**
 * How much colour the staff carries (handoff 12).
 *
 * Colour is not a binary here: the trainer paints two systems, the instrument
 * hues before the playhead and the timing colours after it, and a player
 * reading music may want to silence them independently. These are the two
 * systems taken away one at a time, in that order.
 *
 * - `all` — both, which is the default and the trainer's normal behaviour.
 * - `results` — the hues go and the judgement stays: **plain staff ink ahead
 *   of the playhead, timing colours behind it.** What is coming reads as
 *   notation and nothing else, and how it went still reads at a glance. This
 *   is the state to sight-read in.
 * - `mono` — both go, so the page reads as plain notation throughout.
 *
 * `results` is the state handoff 12 §1 calls "targets only" and describes the
 * other way round — hues kept, judgement dropped. It was built that way and is
 * **deliberately reversed**, on the user's word, given three times: what they
 * want silenced on a staff is the pitch tint, not the mark. Their sentence is
 * the spec — "all the notes to the right of the playhead should have no
 * colour, after the playhead they should all have timing colours". Don't
 * "restore" the handoff's reading without asking.
 *
 * Sheet only. The roll has no such choice: a falling lane is a stack of
 * *lanes*, and stripping their hues would leave nothing to tell one from
 * another.
 */
export type ColourMode = "all" | "results" | "mono";

/**
 * How a note is named: by letter, or by what it *does* in the key.
 *
 * Piano only. A degree is a statement about a scale, and a drum pad is not in
 * one — handoff 11 §3.3 keeps degrees, key and sheet off every pads frame for
 * the same reason.
 */
export type NoteLabel = "note" | "degree";

/**
 * What is persisted across launches (the Tauri store). Which instrument is on
 * screen is not a setting: the view follows the current lesson's.
 */
interface SettingsSnapshot {
  theme: Theme;
  /** Superseded by the three bus levels; still read so old stores migrate. */
  volume?: number;
  volNotes: number;
  volGuide: number;
  volMetronome: number;
  soundOutput: SoundOutput;
  /** Superseded by `volMetronome` being above zero; read so an old store migrates. */
  metronome?: boolean;
  monitorOpen: boolean;
  padLayout: PadLayout;
  laneOrientation: LaneOrientation;
  laneMode: LaneMode;
  pageSpacing?: Spacing;
  /** Superseded by `colourMode`; still read so an old store migrates. */
  sheetInk?: "colour" | "mono";
  /** `targets` is the middle state's old name, migrated on read. */
  colourMode?: ColourMode | "targets";
  noteLabel?: NoteLabel;
  keyOverride?: number | null;
  latencyMs: number;
  /** The MIDI input picked by hand, by name; null after Disconnect. */
  midiDevice?: string | null;
}

/** The OS preference, used until the player picks a side themselves. */
function systemTheme(): Theme {
  if (typeof window === "undefined" || !window.matchMedia) return "dark";
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/**
 * The guide and click levels a stored snapshot should restore to.
 *
 * Pure, so the one thing here that can silently change what a returning player
 * hears is testable. Two shapes arrive:
 *
 * - **After the faders became the switches**, the levels are the whole truth
 *   and are taken as they are.
 * - **Before**, each was gated by a flag *on top of* its level. The click had
 *   a persisted flag, so a stored `false` means silence whatever the fader
 *   says. The guide's flag was session state that began every run off, so no
 *   run ever started with it audible however loud the fader was left — and
 *   restoring that level would start playing the lesson at someone who had
 *   never once heard it.
 *
 * The old shape is recognised by the flag still being there. That costs the
 * guide level a returning player never actually used, which is the price of
 * not surprising them with sound.
 */
export function busLevelsFrom(
  saved: Partial<SettingsSnapshot>,
  guideNow: number,
  metronomeNow: number,
): { guide: number; metronome: number } {
  const guide = busLevel(saved.volGuide, guideNow);
  const metronome = busLevel(saved.volMetronome, metronomeNow);
  if (typeof saved.metronome !== "boolean") return { guide, metronome };
  return { guide: 0, metronome: saved.metronome ? metronome : 0 };
}

/**
 * A stored fader level, or `fallback` when the store holds none. Brought
 * inside 0..1: a fader cannot show anything else, and a gain above 1 is a
 * bus louder than the app can otherwise be made.
 */
export function busLevel(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;
}

export const useSettings = defineStore("settings", () => {
  /**
   * Dark (Maschine chassis) or light (one flat Ableton grey). Follows the OS
   * on first run, then whatever the player last chose.
   *
   * Persisted through the Tauri store like everything else — invariant 7 rules
   * out localStorage, so the design brief's "persist in localStorage" is met
   * with the store plugin instead.
   */
  const theme = ref<Theme>(systemTheme());
  /**
   * One level per audio bus. Three faders rather than one because they
   * compete: the click has to cut through while you are learning the pattern
   * and get out of the way once you are not, and the guide part belongs
   * under your own playing rather than level with it.
   *
   * **A fader at zero is also the switch.** The bar carried a `GUIDE | CLICK`
   * pair that did nothing a fader could not: both were audio gates and nothing
   * else, each with its own bus here, so the pair was a second way to say the
   * same thing in the one row that is tight for width.
   *
   * The guide starts at zero, which is what the pair's own default said. Its
   * toggle was session state that began every run off, so nobody has ever
   * heard the guide without asking for it, and a fader defaulting to 0.6 would
   * have started playing the lesson along with them.
   */
  const volNotes = ref(0.9);
  const volGuide = ref(0);
  const volMetronome = ref(0.9);
  const soundOutput = ref<SoundOutput>("internal");
  /** MIDI log, shown as an overlay over the lane. Off by default — it is a
   *  diagnostic, and the design gives the lane the whole stage. */
  const monitorOpen = ref(false);
  /** 4x4 (MPC style) or 2x8 (Launchkey and most 2-row controllers). */
  const padLayout = ref<PadLayout>("4x4");
  /** Scrolling (right-to-left) is the designed view; falling is the alternative. */
  const laneOrientation = ref<LaneOrientation>("horizontal");
  /** Roll or notation. The roll is the default — sheet is the specialist view. */
  const laneMode = ref<LaneMode>("roll");
  /** The page's spacing. By time by default, as every page was before turn 13. */
  const pageSpacing = ref<Spacing>("time");
  /** Sheet's colour. Everything on by default: the hues are how the app names
   *  a pitch everywhere else, so the staff arrives speaking that language. */
  const colourMode = ref<ColourMode>("all");
  /** Letters by default: degrees are the specialist reading, as sheet is. */
  const noteLabel = ref<NoteLabel>("note");
  /**
   * A key chosen by hand, overriding the one derived from the lesson's notes.
   *
   * Null means "read it off the music", which is right nearly always — the
   * override exists because a clip that uses only part of a scale honestly
   * derives a smaller signature, and only the player knows what it is really
   * in. Kept as fifths, the same currency the staff and the degrees both take.
   */
  const keyOverride = ref<number | null>(null);

  /**
   * Timing calibration: milliseconds subtracted from every hardware strike
   * before it is graded (M7). Positive means the rig makes you play late —
   * a DAW's output buffer, a controller's own scan — and this cancels it.
   *
   * Only hardware carries it. A mouse click or a computer key has no rig
   * between the intent and the timestamp, so there is nothing to cancel.
   */
  const latencyMs = ref(0);

  /**
   * The MIDI input the player last picked, remembered by name so launch can
   * reopen it (`engine/midi-port.ts` has the rule). `undefined` is "never
   * chosen", `null` is "pressed Disconnect" — two different answers to
   * whether to open anything by ourselves.
   */
  const midiDevice = ref<string | null | undefined>(undefined);

  /** True once persisted values have been loaded (or confirmed absent). */
  const hydrated = ref(false);

  // Every setting, by the name it is saved under. One list for the three
  // things that go over all of them: what the store hands out, what is
  // watched for a change, and what a save writes.
  const fields = {
    theme,
    volNotes,
    volGuide,
    volMetronome,
    soundOutput,
    monitorOpen,
    padLayout,
    laneOrientation,
    laneMode,
    pageSpacing,
    colourMode,
    noteLabel,
    keyOverride,
    latencyMs,
    midiDevice,
  };
  const state = reactive(fields);

  // What the player changed before the store answered, by name, noted as it
  // happens. It used to be worked out afterwards, as whatever no longer held
  // its starting value — so a setting moved and moved back, which is the
  // player saying they want the value it starts with, was taken for one
  // nobody had touched, and the saved value replaced it.
  const touched = new Set<keyof typeof fields>();
  const stopNoting = (Object.keys(fields) as (keyof typeof fields)[]).map((key) =>
    watch(fields[key] as Ref<unknown>, () => touched.add(key), { flush: "sync" }),
  );

  // Hydrate from the Tauri store (no-op / undefined in the browser). A
  // setting changed before the store answered is the player's newer word:
  // it is put back over what was saved, and saved with it.
  void persistGet<SettingsSnapshot>("settings").then((saved) => {
    for (const stop of stopNoting) stop();
    const early = [...touched].map((key) => [key, state[key]] as const);
    if (saved) {
      if (saved.theme === "dark" || saved.theme === "light") theme.value = saved.theme;
      // A store written before the split has one level; seed all three from
      // it so an upgrade does not silently reset the player's volume.
      if (typeof saved.volume === "number") {
        const all = busLevel(saved.volume, volNotes.value);
        volNotes.value = all;
        volGuide.value = all;
        volMetronome.value = all;
      }
      volNotes.value = busLevel(saved.volNotes, volNotes.value);
      const levels = busLevelsFrom(saved, volGuide.value, volMetronome.value);
      volGuide.value = levels.guide;
      volMetronome.value = levels.metronome;
      // Each of these is one of a few words, and only those words are taken:
      // the store is a file, and a value nothing here knows would be handed
      // to a renderer or the audio gate as though it meant something.
      if (saved.soundOutput === "internal" || saved.soundOutput === "external") {
        soundOutput.value = saved.soundOutput;
      }
      if (typeof saved.monitorOpen === "boolean") monitorOpen.value = saved.monitorOpen;
      if (saved.padLayout === "4x4" || saved.padLayout === "2x8") padLayout.value = saved.padLayout;
      if (saved.laneOrientation === "vertical" || saved.laneOrientation === "horizontal") {
        laneOrientation.value = saved.laneOrientation;
      }
      if (saved.laneMode === "roll" || saved.laneMode === "sheet" || saved.laneMode === "page") {
        laneMode.value = saved.laneMode;
      }
      if (saved.pageSpacing === "time" || saved.pageSpacing === "printed") {
        pageSpacing.value = saved.pageSpacing;
      }
      // The two-state toggle this replaced maps straight onto the ends of
      // the new three, so an upgrade keeps whatever was chosen.
      if (saved.sheetInk === "colour") colourMode.value = "all";
      if (saved.sheetInk === "mono") colourMode.value = "mono";
      // `targets` was the middle state before it was reversed. It is the same
      // slot on the toggle, so a store written under the old name lands on
      // the middle state rather than silently falling back to the default.
      if (saved.colourMode === "targets") colourMode.value = "results";
      if (saved.colourMode === "all" || saved.colourMode === "results" || saved.colourMode === "mono") {
        colourMode.value = saved.colourMode;
      }
      if (saved.noteLabel === "note" || saved.noteLabel === "degree") noteLabel.value = saved.noteLabel;
      // A key is fifths from seven flats to seven sharps (`authoredKey`); a
      // number outside that names no signature, and the staff would be asked
      // to draw one.
      keyOverride.value = authoredKey({ key: saved.keyOverride ?? undefined });
      if (typeof saved.latencyMs === "number") latencyMs.value = clampLatency(saved.latencyMs);
      if (typeof saved.midiDevice === "string" || saved.midiDevice === null) midiDevice.value = saved.midiDevice;
    }
    Object.assign(state, Object.fromEntries(early));
    hydrated.value = true;
    // Saved here and not left to the watcher below: where the early choice
    // is all there is (a first launch), putting it back changes nothing, and
    // a watcher that sees no change saves nothing.
    if (early.length > 0) void persistSet("settings", { ...state } satisfies SettingsSnapshot);
  });

  // Persist on change. Guarded so the async hydrate above doesn't get
  // clobbered by an initial write before it lands.
  watch(state, () => {
    if (hydrated.value) void persistSet("settings", { ...state } satisfies SettingsSnapshot);
  });

  return { ...fields, hydrated };
});
