/**
 * What the Ableton Link toggle says about the session (handoff 16b).
 *
 * Two states had nothing to say for themselves. A join that was refused left
 * the toggle off, which looks exactly like never having pressed it, with the
 * reason in the developer console. And a session with nobody else in it —
 * the common case: Link not switched on in Ableton, or macOS (15 and later)
 * not letting Melodable onto the local network — showed a toggle that was
 * on, a badge reading 0 and a tempo that did not follow, with nothing to say
 * why. The user's yes, 23 Dec 2026: a refused join says so at the toggle,
 * and after a short wait alone the bar names the two usual causes.
 *
 * `joining` is that short wait: a peer is found within a second or two on a
 * working network, so 0 straight after pressing is not yet news.
 */

export type LinkStatus = "off" | "refused" | "joining" | "alone" | "joined";

/** How long the session may hold nobody else before the bar says why it might. */
export const ALONE_AFTER_MS = 5000;

export interface LinkFacts {
  /** Joined, as the last state from Rust says. */
  enabled: boolean;
  /** Other apps in the session. */
  peers: number;
  /** Why the last join was refused, or null when it was not (or since). */
  refused: string | null;
  /** How long the session has been on with nobody else in it, in ms; 0 when it has not. */
  aloneMs: number;
}

export function linkStatus(f: LinkFacts): LinkStatus {
  if (!f.enabled) return f.refused !== null ? "refused" : "off";
  if (f.peers > 0) return "joined";
  return f.aloneMs >= ALONE_AFTER_MS ? "alone" : "joining";
}

/**
 * The toggle's tooltip in each state. The two causes are named where they are
 * switched: Ableton's own Link switch, which its control bar shows by
 * default, and the Local Network list in macOS's Privacy & Security, where an
 * app that was refused stays refused until it is allowed by hand.
 */
export function linkTip(status: LinkStatus, peers: number, refused: string | null): string {
  switch (status) {
    case "off":
      return "Ableton Link — lock tempo and downbeat to Ableton";
    case "refused":
      return `Couldn't join the Link session${refused ? ` (${refused})` : ""}. Click to try again.`;
    case "joining":
      return "Ableton Link on — looking for Ableton on the network…";
    case "alone":
      return (
        "Ableton Link is on, but nobody else is in the session. Is Link switched on in Ableton? " +
        "Its Link switch is at the left of the control bar. And has macOS let Melodable onto the " +
        "local network? System Settings → Privacy & Security → Local Network."
      );
    case "joined":
      return `Ableton Link on — ${peers} ${peers === 1 ? "peer" : "peers"}. Tempo and downbeat follow the session.`;
  }
}
