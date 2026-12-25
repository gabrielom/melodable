/**
 * Frontend side of the MIDI bridge.
 *
 * Do NOT reach for `navigator.requestMIDIAccess()` here: Tauri renders in the
 * OS webview (WebKit on macOS/Linux) which has no Web MIDI. All MIDI comes up
 * from Rust as `midi://message` events.
 */

import { ref } from "vue";
import type { MidiMessage } from "@/engine/types";
import { dawCompanion } from "@/engine/midi-port";
import { invoke, isTauri, useNativeEvent } from "./tauri";

/**
 * `onNotice` hears what became of the DAW port, in words, for the MIDI
 * monitor: opened, failed, or not there. It is the one part of connecting that
 * could fail without anything on screen saying so. It also hears a device
 * going and coming back (handoff 16d).
 */
export function useMidi(
  onMessage: (m: MidiMessage) => void,
  onNotice: (text: string, about?: MidiMessage["port"]) => void = () => {},
) {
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

  const subscribe = useNativeEvent<MidiMessage>("midi://message", onMessage);

  /**
   * One thing at a time. A scan, a pick, a Disconnect and the reopening of a
   * device that came back each ask Rust for several things in turn and set
   * what the chip says in between, and nothing kept them apart. The scan
   * runs every three seconds by itself, so each of the others could land in
   * the middle of it. Shown with Rust faked as the queue it is: a device
   * picked while the scan that found the old one gone was in flight was
   * opened and then closed by that scan's own close, the chip saying it was
   * connected; Disconnect pressed in the same moment left the chip waiting
   * for a device nobody was waiting for; and a pick made while a device was
   * being reopened left Rust on one device and the chip on the other. Each
   * waits its turn now, in the order asked.
   */
  let last: Promise<unknown> = Promise.resolve();
  function inTurn<T>(job: () => Promise<T>): Promise<T> {
    const run = last.then(job, job);
    last = run.catch(() => {});
    return run;
  }

  /**
   * `quiet` is the background scan that waits for a device to be plugged in:
   * it leaves `busy` and `error` alone, so an open menu doesn't flicker to
   * "scanning…" every few seconds or lose an error the player is reading.
   */
  const refreshPorts = (quiet = false): Promise<void> => inTurn(() => scan(quiet));
  async function scan(quiet: boolean): Promise<void> {
    if (!quiet) error.value = "";
    if (!isTauri()) {
      ports.value = [];
      if (!quiet) error.value = "Run inside Tauri (npm run tauri dev) to see MIDI devices.";
      return;
    }
    try {
      if (!quiet) busy.value = true;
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
    onNotice(`device gone · ${name} · waiting for it to come back`, "main");
    try {
      await invoke("close_midi_port");
    } catch (e) {
      console.warn("midi: could not close a port that has gone", e);
    }
  }

  /**
   * Open the port at `index` of the list as it stands when this is asked.
   * It is opened by its name: by the time its turn comes a scan may have
   * found the list changed, and the same place in it is another device.
   *
   * `unlessOpen` is for a device the app opens by itself: by its turn the
   * player may have picked one, and a pick is not to be undone by a guess.
   */
  function connect(index: number, unlessOpen = false): Promise<void> {
    const wanted = ports.value[index];
    return inTurn(() => open(index, wanted, unlessOpen));
  }
  async function open(
    asked: number,
    wanted: string | undefined,
    unlessOpen: boolean,
  ): Promise<void> {
    if (unlessOpen && connectedIndex.value !== null) return;
    error.value = "";
    if (!isTauri()) return;
    const index = wanted === undefined ? asked : ports.value.indexOf(wanted);
    if (index < 0) {
      error.value = `${wanted} is no longer there`;
      return;
    }
    try {
      busy.value = true;
      // Listening before the port is opened: opened first, as it was, a port
      // could send its first messages to nobody.
      if (!(await subscribe())) return;
      const name = await invoke<string>("open_midi_port", { index });
      connectedIndex.value = index;
      connectedName.value = name;
      if (gone.value === name) onNotice(`device back · ${name}`, "main");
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
    } catch (e) {
      error.value = String(e);
      connectedIndex.value = null;
      connectedName.value = "";
    } finally {
      busy.value = false;
    }
  }

  const disconnect = (): Promise<void> => inTurn(close);
  async function close(): Promise<void> {
    gone.value = "";
    if (!isTauri()) return;
    try {
      await invoke("close_midi_port");
    } catch (e) {
      error.value = String(e);
    }
    connectedIndex.value = null;
    connectedName.value = "";
  }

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
