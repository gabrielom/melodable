/**
 * The sustain pedal: a key let go under it is still sounding.
 *
 * **A long note still sounding under the pedal is graded as held**, the way a
 * piano sounds — the user's choice. What is graded is what is heard: a hand
 * that lifts to reach the next chord while the foot holds the last one has not
 * dropped it.
 *
 * The pedal is MIDI controller 64, the damper, and it is down at 64 and over —
 * the MIDI convention, which also puts a continuous pedal's half-way on one
 * side or the other. While it is down, letting go of a key does not end its
 * note. The note ends when the pedal comes up, which is graded exactly as
 * letting go is, so lifting the foot early costs what lifting the finger early
 * did; or when the same key is struck again, as a string struck again under
 * the pedal starts a new note and the old one is over.
 *
 * Only the *grading* moves. The key's light and the four-corner gesture still
 * follow the finger — the keyboard on screen shows what the hands are doing,
 * and a grab made of notes the pedal is holding is not a grab.
 *
 * With no pedal plugged in nothing changes, because nothing ever says it is
 * down.
 */

/** The damper pedal's controller number. */
export const SUSTAIN_CC = 64;

/** The pedal is down at this value and over. */
export const PEDAL_DOWN_AT = 64;

/**
 * The pedal followed through a sitting, in terms of lanes: whatever a key's
 * lane is, the same number goes in on its release and comes out when its note
 * ends. It decides only *when* a note ends; the caller closes the hold.
 */
export class SustainPedal {
  private down = false;
  /** Lanes let go while the pedal was down: still sounding, their holds open. */
  private readonly ringing = new Set<number>();

  /**
   * A key was let go. True when its note ends now; false when the pedal keeps
   * it sounding, and its end is owed until the pedal comes up.
   */
  keyUp(lane: number): boolean {
    if (!this.down) return true;
    this.ringing.add(lane);
    return false;
  }

  /**
   * A key was struck. True when the pedal was still holding a note on that
   * lane — which ends now, at this strike, before the strike is graded.
   */
  keyDown(lane: number): boolean {
    return this.ringing.delete(lane);
  }

  /**
   * The pedal moved to `value` (0–127). The lanes whose notes end now: all
   * that it was holding, once it comes up, and none otherwise. A pedal sends
   * the same position more than once, and a continuous one sends every value
   * on the way, so only crossing the line counts.
   */
  move(value: number): number[] {
    const down = value >= PEDAL_DOWN_AT;
    if (down === this.down) return [];
    this.down = down;
    if (down) return [];
    const ended = [...this.ringing];
    this.ringing.clear();
    return ended;
  }

  /** A device opened or dropped: nothing of the last one is down any more. */
  reset(): void {
    this.down = false;
    this.ringing.clear();
  }
}
