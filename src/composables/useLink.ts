/**
 * Frontend side of the Ableton Link bridge (M6).
 *
 * Same shape as `useMidi`: Rust owns the session, pushes snapshots up as
 * `link://state` events, and this composable holds the latest one. It does no
 * timing work itself — `useTrainer` decides how the transport follows.
 *
 * Link is behind a cargo feature, so `available` may be false in a build made
 * without CMake. Callers should hide the toggle rather than fail loudly.
 *
 * A join that is refused leaves the toggle off and says so there, with the
 * reason (`refused`); a session that stays empty past a short wait is told
 * apart from one still being looked for (`status`, handoff 16b). Anything
 * else that fails is logged and nothing more.
 */

import { computed, onScopeDispose, ref } from "vue";
import type { LinkState } from "@/engine/types";
import { ALONE_AFTER_MS, linkStatus } from "@/engine/link-status";
import { invoke, isTauri, useNativeEvent } from "./tauri";

export function useLink(onState?: (s: LinkState) => void) {
  const available = ref(false);
  const enabled = ref(false);
  const peers = ref(0);
  /** Why the last join was refused; null when it was not, and again on the next try. */
  const refused = ref<string | null>(null);
  /**
   * How long the session has been on with nobody else in it. Kept as a
   * moment and read against a clock that a timer ticks over once, at the
   * wait's end: the states Rust pushes stop arriving if its poll thread
   * does, and the bar should still have its say.
   */
  const aloneSince = ref<number | null>(null);
  const now = ref(performance.now());
  let aloneTimer: ReturnType<typeof setTimeout> | null = null;

  const status = computed(() =>
    linkStatus({
      enabled: enabled.value,
      peers: peers.value,
      refused: refused.value,
      aloneMs: aloneSince.value === null ? 0 : now.value - aloneSince.value,
    }),
  );

  // Only while joined. Rust queues snapshots as it polls, and one already on
  // its way when Link was left said `enabled`: applied, it switched the toggle
  // back on with Link off, and five seconds later the bar said nobody else
  // was in the session. The cost is a snapshot that arrives before the join's
  // own answer, which is dropped; the answer carries the same state and the
  // next poll is 33ms behind it.
  const subscribe = useNativeEvent<LinkState>("link://state", (state) => {
    if (enabled.value) apply(state);
  });

  function apply(s: LinkState): void {
    enabled.value = s.enabled;
    peers.value = s.peers;
    watchAlone();
    // A leave is passed on as well as a join, so that whoever follows the
    // session lets go of it (`followLink` drops its grid; the two are a pair).
    onState?.(s);
  }

  /** Start the wait when the session empties, and end it when it fills or is left. */
  function watchAlone(): void {
    if (!enabled.value || peers.value > 0) {
      aloneSince.value = null;
      if (aloneTimer) clearTimeout(aloneTimer);
      aloneTimer = null;
      return;
    }
    if (aloneSince.value !== null) return;
    aloneSince.value = now.value = performance.now();
    aloneTimer = setTimeout(() => {
      aloneTimer = null;
      now.value = performance.now();
    }, ALONE_AFTER_MS + 50);
  }

  /** Ask Rust whether this build has Link at all. */
  async function probe(): Promise<void> {
    if (!isTauri()) return;
    try {
      available.value = await invoke<boolean>("link_available");
    } catch (e) {
      console.warn("link: could not ask whether this build has Link", e);
    }
  }

  /**
   * Join or leave the session. `quantum` is one bar of the lesson in beats
   * (`linkQuantum`) — the unit both apps agree a bar line on. `bpm` seeds the
   * Link instance so that if we end up founding the session rather than joining
   * one, the tempo we contribute is the one on screen.
   */
  async function setEnabled(on: boolean, quantum: number, bpm: number): Promise<void> {
    if (!isTauri()) return;
    refused.value = null;
    try {
      if (on && !(await subscribe())) return;
      const s = await invoke<LinkState>("link_enable", { enabled: on, quantum, bpm });
      apply(s);
      if (on && !s.enabled) refused.value = "Link did not switch on";
    } catch (e) {
      console.warn(`link: could not ${on ? "join" : "leave"} the session`, e);
      // `enabled` is left as Rust last said it was. A join refused from off is
      // off, and says why. A leave, or a new bar length, refused while joined
      // changed nothing in Rust, so the toggle stays on: switched off here it
      // would stay off for good, every later snapshot being one that arrives
      // while off (the gate on `subscribe`), with Melodable still a peer.
      if (on && !enabled.value) refused.value = e instanceof Error ? e.message : String(e);
    }
  }

  /** Push our tempo out to the session — the slider driving Ableton. */
  async function proposeTempo(bpm: number): Promise<void> {
    if (!isTauri() || !enabled.value) return;
    try {
      await invoke("link_set_tempo", { bpm });
    } catch (e) {
      console.warn("link: could not set the session's tempo", e);
    }
  }

  onScopeDispose(() => {
    if (aloneTimer) clearTimeout(aloneTimer);
    aloneTimer = null;
  });

  return { available, enabled, peers, refused, status, probe, setEnabled, proposeTempo };
}
