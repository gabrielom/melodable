/**
 * Frontend side of the MIDI bridge.
 *
 * Do NOT reach for `navigator.requestMIDIAccess()` here: Tauri renders in the
 * OS webview (WebKit on macOS/Linux) which has no Web MIDI. All MIDI comes up
 * from Rust as `midi://message` events.
 */

import { ref, onUnmounted } from "vue";
import type { MidiMessage } from "@/engine/types";
import { dawCompanion } from "@/engine/midi-port";

/** True when running inside the Tauri shell (rather than a plain browser tab). */
export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/**
 * `onNotice` hears what became of the DAW port, in words, for the MIDI
 * monitor: opened, failed, or not there. It is the one part of connecting that
 * could fail without anything on screen saying so. It also hears a device
 * going and coming back (handoff 16d).
 */
export function useMidi(onMessage: (m: MidiMessage) => void, onNotice: (text: string) => void = () => {}) {
  const ports = ref<string[]>([]);
  const connectedIndex = ref<number | null>(null);
  const connectedName = ref<string>("");
  const error = ref<string>("");
  const busy = ref(false);
  /**
   * The device that left the port list while it was open, waited for by name
   * until it is back or another is picked (handoff 16d). midir says nothing
   * when a port goes, but the list does: Core MIDI leaves an offline device's
   * endpoints out of it. Before this the chip went on showing the device as
   * connected, and plugging it back in did nothing until it was picked again.
   */
  const gone = ref<string>("");

  let unlisten: (() => void) | null = null;

  /** Lazily import the Tauri API so browser-only dev doesn't hard-crash. */
  async function api() {
    const [{ invoke }, { listen }] = await Promise.all([
      import("@tauri-apps/api/core"),
      import("@tauri-apps/api/event"),
    ]);
    return { invoke, listen };
  }

  /**
   * `quiet` is the background scan that waits for a device to be plugged in:
   * it leaves `busy` and `error` alone, so an open menu doesn't flicker to
   * "scanning…" every few seconds or lose an error the player is reading.
   */
  async function refreshPorts(quiet = false): Promise<void> {
    if (!quiet) error.value = "";
    if (!isTauri()) {
      ports.value = [];
      if (!quiet) error.value = "Run inside Tauri (npm run tauri dev) to see MIDI devices.";
      return;
    }
    try {
      if (!quiet) busy.value = true;
      const { invoke } = await api();
      const next = await invoke<string[]>("list_midi_ports");
      // Same list, same array: nothing downstream re-renders for a scan
      // that found what was already there.
      if (next.length !== ports.value.length || next.some((p, i) => p !== ports.value[i])) {
        ports.value = next;
      }
      // The open device by name: its place moves when another is plugged in
      // ahead of it, and when it is not there at all it has gone.
      if (connectedIndex.value !== null) {
        const at = next.indexOf(connectedName.value);
        if (at >= 0) connectedIndex.value = at;
        else await lose();
      }
    } catch (e) {
      if (!quiet) error.value = String(e);
    } finally {
      if (!quiet) busy.value = false;
    }
  }

  /**
   * The open device has left the list: unplugged, or switched off. Its
   * connection is closed — kept, it would look alive and receive nothing —
   * and its name kept, so the chip can say which device went and the scan
   * can open it again the moment it is back.
   */
  async function lose(): Promise<void> {
    if (connectedIndex.value === null) return;
    const name = connectedName.value;
    connectedIndex.value = null;
    connectedName.value = "";
    gone.value = name;
    onNotice(`device gone · ${name} · waiting for it to come back`);
    try {
      const { invoke } = await api();
      await invoke("close_midi_port");
    } catch (e) {
      console.warn("midi: could not close a port that has gone", e);
    }
  }

  async function connect(index: number): Promise<void> {
    error.value = "";
    if (!isTauri()) return;
    try {
      busy.value = true;
      const { invoke, listen } = await api();
      const name = await invoke<string>("open_midi_port", { index });
      connectedIndex.value = index;
      connectedName.value = name;
      if (gone.value === name) onNotice(`device back · ${name}`);
      gone.value = "";

      // The device's DAW port too, for its drum pads: a DAW taking the
      // controller over moves them there (see `dawCompanion`). Best effort —
      // the keys and everything else still come through the port just opened.
      const companion = dawCompanion(ports.value, name);
      if (companion !== null) {
        await invoke<string>("open_midi_companion", { index: companion }).then(
          (daw) => onNotice(`DAW port open · ${daw}`),
          (e) => onNotice(`DAW port failed · ${String(e)}`),
        );
      } else {
        onNotice(`no DAW port beside ${name}`);
      }

      if (!unlisten) {
        unlisten = await listen<MidiMessage>("midi://message", (e) => onMessage(e.payload));
      }
    } catch (e) {
      error.value = String(e);
      connectedIndex.value = null;
      connectedName.value = "";
    } finally {
      busy.value = false;
    }
  }

  async function disconnect(): Promise<void> {
    gone.value = "";
    if (!isTauri()) return;
    try {
      const { invoke } = await api();
      await invoke("close_midi_port");
    } catch (e) {
      error.value = String(e);
    }
    connectedIndex.value = null;
    connectedName.value = "";
  }

  onUnmounted(() => {
    if (unlisten) unlisten();
    unlisten = null;
  });

  return {
    ports,
    connectedIndex,
    connectedName,
    gone,
    error,
    busy,
    refreshPorts,
    connect,
    disconnect,
  };
}
