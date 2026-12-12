/**
 * The four-corner gesture: a transport button made of the controller itself.
 *
 * Hold the **two lowest and the two highest keys** of the keyboard, or the
 * **four corner pads**, together, and the trainer stops a run that is going —
 * holding its last frame — or starts one that is not. Melodics has the same
 * gesture; the point is never having to take your hands off the controller to
 * reach the Space bar.
 *
 * It has to work on a controller whose octave or pad bank we are never told,
 * so neither shape is written as note numbers:
 *
 * - **Keys**: two tight pairs — a semitone for the outermost keys counting
 *   the black one, a whole tone for the outermost white keys — **whose outer
 *   notes are as far apart as the whole keyboard is wide** (`edgeGesture`).
 *   That last clause is the rule; the pairs alone are not, see below.
 * - **Pads**: four pads of a sixteen-pad bank whose lowest and highest are
 *   exactly 15 apart. Every layout puts the bank's first and last note on two
 *   of its corners — the MPC 4×4 (0, 3, 12, 15), a 2×8 of two 4×2 halves
 *   (0, 4, 11, 15), a 2×8 filled row by row (0, 7, 8, 15) — and they disagree
 *   only about where the other two corners are. The first version listed
 *   those three layouts and accepted nothing else, and the Launchkey MK4's
 *   pads were refused: its drum pads send 36–51 on channel 10, but its grid is
 *   drawn only as a picture in Novation's guide and was guessed wrong. So the
 *   rule now holds only what every layout shares, and a bank shifted up by 16
 *   is the same shape.
 *
 * **Two tight pairs an octave apart is music, not a gesture.** That was the
 * whole keys rule at first, on the reasoning that "two minor-second clusters
 * grabbed at once is not something music asks for". It is exactly what two
 * hands moving by step ask for: play the intro of the imported Lavoe montuno
 * with any legato at all and bar 4 holds D4 and F5 while E♭4 and G5 go down —
 * a semitone below, a whole tone above, seventeen across — and the run stopped
 * there on every pass, then started again four bars later. The user reported
 * it as the song stopping and starting when certain keys were hit together.
 * No tightening of the pairs fixes that; what separates the gesture from the
 * music is *where on the keyboard* it is, and the outermost keys are the one
 * place two hands never both are by accident. Two notes as far apart as the
 * keyboard is wide can only be its first and last key, whatever octave it is
 * shifted to — so the keyboard's width is all that has to be known.
 *
 * The pad shape is looser — a C minor triad doubled an octave up is exactly
 * the 4×4's `0, 3, 12, 15` — so it only counts when the notes come from pads:
 * MIDI channel 10, where drum pads send by convention and the Launchkey's do,
 * or a pads lesson, where every strike is a pad.
 */

/** A note that is down: which, on what channel (0–15), and when it was struck. */
export interface HeldNote {
  note: number;
  channel: number;
  /** Seconds on any one clock — only the differences are read. */
  at: number;
}

/**
 * How close together the four strikes must land to be one grab.
 *
 * Generous on purpose. It was 0.5s at first and a hand that set down the
 * left pair and then the right took longer than that. Only notes still held
 * count, so a wide window lets in nothing played and released on the way;
 * what it keeps out is a note held down since long before — a sustained bass,
 * or one whose note-off never arrived.
 */
export const GESTURE_WINDOW = 1.5;

/**
 * Whether two keys at one end can be "the two keys at the edge". A semitone is
 * the two outermost keys counting the black one (C and C♯); a whole tone is
 * the two outermost *white* keys (C and D), which is what a hand reaching for
 * the corners of a keyboard actually lands on — the user's first try on the
 * Launchkey was C3 D3 at the bottom and B6 C7 at the top, and the semitone-only
 * rule turned it down. At the top the two readings agree, B and C being a
 * semitone apart either way.
 */
const edgePair = (gap: number) => gap === 1 || gap === 2;

/**
 * The sizes MIDI keyboards are made in, as a count of keys.
 *
 * A keyboard's keys are consecutive semitones, so its first and last are one
 * fewer than this apart — `KEYBOARD_SPANS` — and that distance is the same in
 * every octave the controller can be shifted to.
 *
 * The common ones, and the uncommon ones known to exist with MIDI on them
 * (24: LUMI Keys, Seaboard Block; 44: Take 5; 54: Melody 54; 64: RD-64;
 * 68: Vivo S1). A keyboard of a size not listed here cannot make the gesture
 * until its size is added — the monitor says so (`EdgeRefusal`) — and each
 * size added is one more width a coincidence can land on while the keyboard's
 * own is still unknown, which is the reason not to list every number.
 */
export const KEYBOARD_SIZES: readonly number[] = [24, 25, 32, 37, 44, 49, 54, 61, 64, 68, 73, 76, 88];

/** Semitones between the first and last key of each size. */
export const KEYBOARD_SPANS: readonly number[] = KEYBOARD_SIZES.map((keys) => keys - 1);

/**
 * How wide the keyboard is, as far as its port's name says — the semitones
 * between its outermost keys, or 0 when the name carries no size.
 *
 * Makers put the key count in the name ("Launchkey MK4 49 MIDI Out",
 * "Keystation 61 MK3", "LX88+"), and where a standard size appears there it
 * is the key count. Only a whole number counts — the `4` of MK4 and the `49`
 * beside it are different numbers, and `MPK249` says 249, not 49. A name with
 * two different sizes in it says nothing reliable and is read as none.
 *
 * This is a floor, never a ceiling (see `edgeGesture`): a name that
 * understates the keyboard costs nothing, because a wider grab is still
 * taken. Yamaha's NP-32 has 76 keys.
 */
export function keySpanFromName(name: string): number {
  const sizes = new Set<number>();
  for (const m of name.matchAll(/\d+/g)) {
    const n = Number(m[0]);
    if (KEYBOARD_SIZES.includes(n)) sizes.add(n);
  }
  return sizes.size === 1 ? [...sizes][0] - 1 : 0;
}

/** MIDI channel 10, where drum pads send by convention. Zero-based. */
export const DRUM_CHANNEL = 9;

/** A sixteen-pad bank's lowest and highest notes, which are always corners. */
export const PAD_BANK_SPAN = 15;

/**
 * A gesture that was made. `since` is when its first note was struck: until
 * the fourth lands the notes are ordinary strikes, and the caller takes back
 * what they did.
 */
export type EdgeGesture =
  /** The keyboard's ends; `span` is how far apart they are, in semitones. */
  | { kind: "keys"; since: number; span: number }
  | { kind: "pads"; since: number };

/** The four notes of a grab, low to high, and when the first was struck. */
interface Grab {
  notes: [number, number, number, number];
  /** When the first of the four was struck — its strikes are the gesture's. */
  since: number;
  fromPads: boolean;
}

/**
 * The four notes struck as one grab, or null when what is held is not that.
 *
 * Only the strikes inside the window ending at the newest one are looked at,
 * so a note held from earlier — a sustained bass, or one whose note-off never
 * arrived — neither blocks the gesture nor counts towards it.
 */
function grabOf(held: readonly HeldNote[]): Grab | null {
  if (held.length < 4) return null;
  const newest = Math.max(...held.map((h) => h.at));
  const grab = held.filter((h) => newest - h.at <= GESTURE_WINDOW);
  if (grab.length !== 4) return null;
  const notes = [...new Set(grab.map((h) => h.note))].sort((a, b) => a - b);
  if (notes.length !== 4) return null;
  return {
    notes: notes as [number, number, number, number],
    since: Math.min(...grab.map((h) => h.at)),
    fromPads: grab.every((h) => h.channel === DRUM_CHANNEL),
  };
}

/**
 * How far apart the outer notes of a corner-shaped grab are — two tight pairs
 * — or null when the four are not that shape at all.
 */
function cornerSpan([a, b, c, d]: Grab["notes"]): number | null {
  return edgePair(b - a) && edgePair(d - c) ? d - a : null;
}

/**
 * Whether the notes down right now make the gesture, which one, and when the
 * grab began.
 *
 * **The keys shape is two tight pairs as far apart as the keyboard is wide.**
 * `keySpan` is that width as far as it is known — the semitones between the
 * outermost keys, from the port's name or from a grab already made
 * (`EdgeWatcher`) — and 0 when nothing is known yet. It is a **floor**: a
 * grab narrower than the keyboard is two hands somewhere in the middle of it,
 * which is music; one exactly as wide is the ends; and one *wider* cannot be
 * played at all unless the keyboard is bigger than was thought, so it is
 * taken, and the caller learns from it.
 *
 * Either way the width must be one a keyboard is made in (`KEYBOARD_SPANS`).
 * With the size known that changes nothing. With it unknown it is what keeps
 * ordinary voice-leading out: the Lavoe bar that used to stop the run is 17
 * semitones across, which is no keyboard. What can still get through before
 * the first real grab is a coincidence of *exactly* two, three or four
 * octaves — rare, and gone for the sitting once the ends have been held once.
 */
export function edgeGesture(
  held: readonly HeldNote[],
  padsLesson: boolean,
  keySpan = 0,
): EdgeGesture | null {
  const grab = grabOf(held);
  if (!grab) return null;

  const span = cornerSpan(grab.notes);
  if (span !== null && KEYBOARD_SPANS.includes(span) && span >= keySpan) {
    return { kind: "keys", since: grab.since, span };
  }

  if (padsLesson || grab.fromPads) {
    if (grab.notes[3] - grab.notes[0] === PAD_BANK_SPAN) return { kind: "pads", since: grab.since };
  }
  return null;
}

/**
 * A corner-shaped grab that was **not** taken, for the MIDI monitor to say
 * so: the notes arrived and looked like an attempt, and here is why nothing
 * happened. Either it is narrower than the keyboard (`span < keySpan`: a hand
 * that missed the last key, or music), or it is a width no listed keyboard
 * has. `keySpan` is the width it was measured against, 0 for unknown.
 */
export interface EdgeRefusal {
  kind: "refused";
  /** How far apart the grab's outer notes were. */
  span: number;
  keySpan: number;
}

/**
 * The gesture, followed through a sitting: what is held, what has already
 * been acted on, and how wide the keyboard has shown itself to be.
 *
 * It fires **once per grab** and rearms only when all four of its notes have
 * been let go, so a hand resting on the corners does not stop and start the
 * run over and over. Each note is keyed by channel as well as number, so a
 * pad and a key that happen to share a note never stand in for each other.
 *
 * **The keyboard's width is learned, and only ever grows.** It starts from
 * the port's name (`keySpanFromName`) and is raised by every keys gesture
 * taken, because a grab can be narrower than the keyboard — a coincidence —
 * but never wider. It is kept for the sitting and not stored: a stored width
 * goes stale the day a different keyboard turns up under the same port name,
 * and too wide a figure would refuse that keyboard's real corners for ever.
 * Relearning costs one grab.
 */
export class EdgeWatcher {
  private readonly held = new Map<number, HeldNote>();
  /** A taken gesture's notes, until each is let go or struck again. */
  private readonly spent = new Set<number>();
  private keySpan = 0;

  /** A device was opened or dropped: nothing is held, and its width is what its name says. */
  reset(deviceName = ""): void {
    this.held.clear();
    this.spent.clear();
    this.keySpan = keySpanFromName(deviceName);
  }

  /**
   * A key or pad went down at `at`. Returns the gesture this strike
   * completes, a refusal worth reporting, or null for an ordinary note.
   *
   * A refusal is reported only for a grab at least as wide as the smallest
   * keyboard — anything narrower is two hands playing, and the monitor would
   * fill with it.
   */
  down(note: number, channel: number, at: number, padsLesson: boolean): EdgeGesture | EdgeRefusal | null {
    const key = channel * 128 + note;
    this.held.set(key, { note, channel, at });
    // Struck again means it was let go, whether or not its note-off arrived —
    // one lost note-off must not disarm the gesture for the rest of the sitting.
    this.spent.delete(key);
    if (this.spent.size > 0) return null;

    const held = [...this.held.values()];
    const gesture = edgeGesture(held, padsLesson, this.keySpan);
    if (gesture) {
      for (const [k, h] of this.held) if (at - h.at <= GESTURE_WINDOW) this.spent.add(k);
      if (gesture.kind === "keys") this.keySpan = Math.max(this.keySpan, gesture.span);
      return gesture;
    }

    const grab = grabOf(held);
    const span = grab && cornerSpan(grab.notes);
    if (span && span >= KEYBOARD_SPANS[0]) return { kind: "refused", span, keySpan: this.keySpan };
    return null;
  }

  /** A key or pad was let go. */
  up(note: number, channel: number): void {
    const key = channel * 128 + note;
    this.held.delete(key);
    this.spent.delete(key);
  }
}
