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

import { computed, ref, onUnmounted } from "vue";
import type { LinkState } from "@/engine/types";
import { ALONE_AFTER_MS, linkStatus } from "@/engine/link-status";
import { isTauri } from "@/composables/useMidi";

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

  let unlisten: (() => void) | null = null;

  /** Lazily import the Tauri API so browser-only dev doesn't hard-crash. */
  async function api() {
    const [{ invoke }, { listen }] = await Promise.all([
      import("@tauri-apps/api/core"),
      import("@tauri-apps/api/event"),
    ]);
    return { invoke, listen };
  }

  function apply(s: LinkState): void {
    enabled.value = s.enabled;
    peers.value = s.peers;
    watchAlone();
    if (s.enabled) onState?.(s);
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
      const { invoke } = await api();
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
      const { invoke, listen } = await api();
      if (on && !unlisten) {
        unlisten = await listen<LinkState>("link://state", (e) => apply(e.payload));
      }
      const s = await invoke<LinkState>("link_enable", { enabled: on, quantum, bpm });
      apply(s);
      if (on && !s.enabled) refused.value = "Link did not switch on";
    } catch (e) {
      console.warn(`link: could not ${on ? "join" : "leave"} the session`, e);
      enabled.value = false;
      watchAlone();
      if (on) refused.value = e instanceof Error ? e.message : String(e);
    }
  }

  /** Push our tempo out to the session — the slider driving Ableton. */
  async function proposeTempo(bpm: number): Promise<void> {
    if (!isTauri() || !enabled.value) return;
    try {
      const { invoke } = await api();
      await invoke("link_set_tempo", { bpm });
    } catch (e) {
      console.warn("link: could not set the session's tempo", e);
    }
  }

  onUnmounted(() => {
    if (unlisten) unlisten();
    unlisten = null;
    if (aloneTimer) clearTimeout(aloneTimer);
    aloneTimer = null;
  });

  return { available, enabled, peers, refused, status, probe, setEnabled, proposeTempo };
}
