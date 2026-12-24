import { effectScope } from "vue";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A scan, a pick, a Disconnect and a reopening, asked for at once.
 *
 * Rust is faked as what it is to the frontend: commands run one at a time in
 * the order they were asked, each taking a few milliseconds, and `conn` is
 * the connection `MidiState` would hold. The background scan runs every
 * three seconds, so anything the player does can land in the middle of one.
 */
const rust = vi.hoisted(() => ({
  ports: [] as string[],
  conn: null as string | null,
  calls: [] as string[],
  queue: Promise.resolve() as Promise<unknown>,
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: { index?: number }) => {
    const run = rust.queue
      .then(() => new Promise((r) => setTimeout(r, 5)))
      .then(() => {
        rust.calls.push(args?.index === undefined ? cmd : `${cmd}:${args.index}`);
        switch (cmd) {
          case "list_midi_ports":
            return [...rust.ports];
          case "open_midi_port":
            rust.conn = null;
            if (args?.index === undefined || !(args.index in rust.ports)) throw "port not found";
            rust.conn = rust.ports[args.index];
            return rust.conn;
          case "open_midi_companion":
            if (args?.index === undefined || !(args.index in rust.ports)) throw "port not found";
            return rust.ports[args.index];
          case "close_midi_port":
            rust.conn = null;
            return null;
          default:
            return null;
        }
      });
    rust.queue = run.catch(() => {});
    return run;
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

import { useMidi } from "../src/composables/useMidi";
import { portToOpen } from "../src/engine/midi-port";

const KEYS = "Launchkey MK4 49 MIDI Out";
const DAW = "Launchkey MK4 49 DAW Out";
const OTHER = "Arturia KeyStep 37";

describe("the MIDI bridge does one thing at a time", () => {
  beforeEach(() => {
    (globalThis as { window?: unknown }).window = { __TAURI_INTERNALS__: {} };
    rust.ports = [KEYS, DAW, OTHER];
    rust.conn = null;
    rust.calls = [];
    rust.queue = Promise.resolve();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterAll(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  async function opened() {
    const scope = effectScope();
    const midi = scope.run(() => useMidi(() => {}))!;
    await midi.refreshPorts();
    await midi.connect(0);
    expect(rust.conn).toBe(KEYS);
    return { midi, scope };
  }

  it("a device picked while a scan is finding the old one gone stays open", async () => {
    const { midi, scope } = await opened();
    // The Launchkey is unplugged. The scan starts, and before its answer is
    // back the player picks the other device from the menu.
    rust.ports = [OTHER, "IAC Bus 1"];
    const scan = midi.refreshPorts(true);
    const pick = midi.connect(2);
    await Promise.all([scan, pick]);
    expect(midi.connectedName.value).toBe(OTHER);
    // What the chip says is open is what Rust holds open.
    expect(rust.conn).toBe(OTHER);
    expect(midi.gone.value).toBe("");
    scope.stop();
  });

  it("a device is opened by the name it was picked under, wherever the scan finds it", async () => {
    const { midi, scope } = await opened();
    // Picked as the third in the list on screen; by its turn it is the first.
    rust.ports = [OTHER];
    const scan = midi.refreshPorts(true);
    const pick = midi.connect(2);
    await Promise.all([scan, pick]);
    expect(rust.calls.slice(-1)).toEqual(["open_midi_port:0"]);
    expect(rust.conn).toBe(OTHER);
    scope.stop();
  });

  it("a device picked that has gone by its turn says so, and opens nothing in its place", async () => {
    const { midi, scope } = await opened();
    rust.ports = [KEYS, DAW];
    const scan = midi.refreshPorts(true);
    const pick = midi.connect(2);
    await Promise.all([scan, pick]);
    expect(midi.error.value).toContain(OTHER);
    expect(rust.conn).toBe(KEYS);
    expect(midi.connectedName.value).toBe(KEYS);
    scope.stop();
  });

  it("Disconnect pressed while a scan is finding the device gone ends the wait", async () => {
    const { midi, scope } = await opened();
    rust.ports = [OTHER];
    const scan = midi.refreshPorts(true);
    const drop = midi.disconnect();
    await Promise.all([scan, drop]);
    // Disconnect is "stop waiting": the chip must not go on naming the device.
    expect(midi.gone.value).toBe("");
    expect(midi.connectedName.value).toBe("");
    expect(rust.conn).toBeNull();
    scope.stop();
  });

  it("says which port a notice is about: the device's own going and coming back are the main port's", async () => {
    const scope = effectScope();
    const notices: [string, string | undefined][] = [];
    const midi = scope.run(() => useMidi(() => {}, (text, about) => notices.push([text, about])))!;
    await midi.refreshPorts();
    await midi.connect(0);
    rust.ports = [OTHER];
    await midi.refreshPorts(true);
    rust.ports = [KEYS, DAW, OTHER];
    await midi.refreshPorts(true);
    await midi.connect(0);
    const about = (start: string) => notices.find(([text]) => text.startsWith(start))?.[1];
    expect(about("device gone")).toBe("main");
    expect(about("device back")).toBe("main");
    // What became of the DAW port is the DAW port's, as before.
    expect(about("DAW port open")).toBeUndefined();
    scope.stop();
  });

  it("says a device is back only of the one that went", async () => {
    const scope = effectScope();
    const notices: string[] = [];
    const midi = scope.run(() => useMidi(() => {}, (text) => notices.push(text)))!;
    await midi.refreshPorts();
    await midi.connect(0);
    rust.ports = [OTHER];
    await midi.refreshPorts(true);
    expect(midi.gone.value).toBe(KEYS);
    // Another device is picked while the Launchkey is away.
    await midi.connect(0);
    expect(midi.connectedName.value).toBe(OTHER);
    expect(notices.some((n) => n.startsWith("device back"))).toBe(false);
    scope.stop();
  });

  it("goes on waiting for a device that is back in the list and will not open", async () => {
    const { midi, scope } = await opened();
    rust.ports = [OTHER];
    await midi.refreshPorts(true);
    expect(midi.gone.value).toBe(KEYS);
    // Back in the list, but something else holds it: Rust refuses the open.
    await midi.connect(5);
    expect(midi.error.value).not.toBe("");
    expect(midi.connectedName.value).toBe("");
    expect(midi.gone.value).toBe(KEYS);
    scope.stop();
  });

  it("leaves an error the player is reading alone when the background scan runs", async () => {
    const { midi, scope } = await opened();
    await midi.connect(5);
    const said = midi.error.value;
    expect(said).not.toBe("");
    await midi.refreshPorts(true);
    expect(midi.error.value).toBe(said);
    // A scan asked for by hand starts clean.
    await midi.refreshPorts();
    expect(midi.error.value).toBe("");
    scope.stop();
  });

  it("a pick made while a device is being reopened by itself is the one left open", async () => {
    const scope = effectScope();
    const midi = scope.run(() => useMidi(() => {}))!;
    await midi.refreshPorts();
    // The app's own reopening, as App.vue writes it, with the Launchkey remembered.
    const auto = (async () => {
      await midi.refreshPorts(true);
      const i = portToOpen(midi.ports.value, KEYS, midi.gone.value || null);
      if (i !== null && midi.connectedIndex.value === null) await midi.connect(i, true);
    })();
    await new Promise((r) => setTimeout(r, 1));
    const pick = midi.connect(2);
    await Promise.all([auto, pick]);
    expect(midi.connectedName.value).toBe(OTHER);
    expect(rust.conn).toBe(OTHER);
    scope.stop();
  });
});
