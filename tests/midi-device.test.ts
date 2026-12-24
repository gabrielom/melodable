import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";

// The Rust side, faked: a port list that can change between scans, and a
// record of what was asked of it.
const rust = vi.hoisted(() => ({
  ports: [] as string[],
  calls: [] as string[],
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args?: { index?: number }) => {
    rust.calls.push(args?.index === undefined ? cmd : `${cmd}:${args.index}`);
    switch (cmd) {
      case "list_midi_ports":
        return [...rust.ports];
      case "open_midi_port":
      case "open_midi_companion":
        if (args?.index === undefined || !(args.index in rust.ports)) throw "port not found";
        return rust.ports[args.index];
      default:
        return null;
    }
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

import { useMidi } from "../src/composables/useMidi";

const KEYS = "Launchkey MK4 49 MIDI Out";
const DAW = "Launchkey MK4 49 DAW Out";

describe("a device that goes while open (16d)", () => {
  beforeEach(() => {
    (globalThis as { window?: unknown }).window = { __TAURI_INTERNALS__: {} };
    rust.ports = [KEYS, DAW];
    rust.calls = [];
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterAll(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  function open() {
    const notices: string[] = [];
    const midi = useMidi(() => {}, (t) => notices.push(t));
    return { midi, notices };
  }

  it("is noticed by the next scan, closed, and its name kept", async () => {
    const { midi, notices } = open();
    await midi.refreshPorts();
    await midi.connect(0);
    expect(midi.connectedName.value).toBe(KEYS);
    rust.ports = [];
    rust.calls = [];
    await midi.refreshPorts(true);
    expect(midi.connectedIndex.value).toBeNull();
    expect(midi.connectedName.value).toBe("");
    expect(midi.gone.value).toBe(KEYS);
    expect(rust.calls).toContain("close_midi_port");
    expect(notices[notices.length - 1]).toMatch(/^device gone · Launchkey/);
  });

  it("is forgotten once it is back, or another is picked, or Disconnect is pressed", async () => {
    const { midi, notices } = open();
    await midi.refreshPorts();
    await midi.connect(0);
    rust.ports = [];
    await midi.refreshPorts(true);
    rust.ports = ["IAC Bus 1", KEYS, DAW];
    await midi.refreshPorts(true);
    expect(midi.gone.value).toBe(KEYS); // a scan alone does not reopen it
    await midi.connect(1);
    expect(midi.gone.value).toBe("");
    expect(notices).toContain(`device back · ${KEYS}`);

    rust.ports = [];
    await midi.refreshPorts(true);
    rust.ports = ["IAC Bus 1"];
    await midi.connect(0);
    expect(midi.gone.value).toBe("");

    rust.ports = [];
    await midi.refreshPorts(true);
    await midi.disconnect();
    expect(midi.gone.value).toBe("");
  });

  it("is not what happens when another device is plugged in ahead of it", async () => {
    const { midi } = open();
    await midi.refreshPorts();
    await midi.connect(0);
    rust.ports = ["Arturia KeyStep", KEYS, DAW];
    await midi.refreshPorts(true);
    // Still open, and the menu's tick follows it to its new place.
    expect(midi.connectedName.value).toBe(KEYS);
    expect(midi.connectedIndex.value).toBe(1);
    expect(midi.gone.value).toBe("");
  });
});
