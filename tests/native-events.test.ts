import { effectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMidi } from "../src/composables/useMidi";
import { useLink } from "../src/composables/useLink";
import { useNativeEvent } from "../src/composables/tauri";
import { ALONE_AFTER_MS } from "../src/engine/link-status";

const native = vi.hoisted(() => ({ listen: vi.fn(), invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: native.listen }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));

describe("native event lifetime", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("registers before opening MIDI and reuses one listener after reconnecting", async () => {
    const scope = effectScope();
    const receive = vi.fn();
    const stop = vi.fn();
    native.listen.mockResolvedValue(stop);
    native.invoke.mockImplementation(async () => {
      native.listen.mock.calls[0][1]({ payload: { timestampMicros: 42 } });
      return "Device";
    });
    const midi = scope.run(() => useMidi(receive))!;
    await midi.connect(0);
    await midi.connect(0);
    expect(midi.error.value).toBe("");
    expect(receive).toHaveBeenCalledTimes(2);
    expect(receive).toHaveBeenCalledWith({ timestampMicros: 42 });
    expect(native.listen).toHaveBeenCalledTimes(1);
    scope.stop();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("removes a late registration exactly once and ignores callbacks after disposal", async () => {
    const scope = effectScope();
    const stop = vi.fn();
    const receive = vi.fn();
    let finish!: () => void;
    native.listen.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(stop);
        }),
    );
    const subscribe = scope.run(() => useNativeEvent("probe", receive))!;
    const pending = subscribe();
    expect(subscribe()).toBe(pending);
    await vi.waitFor(() => expect(native.listen).toHaveBeenCalledOnce());
    scope.stop();
    native.listen.mock.calls[0][1]({ payload: 1 });
    finish();
    expect(await pending).toBe(false);
    expect(receive).not.toHaveBeenCalled();
    expect(stop).toHaveBeenCalledOnce();
  });

  it("registers nothing for a scope that has gone, asked before or after it went", async () => {
    native.listen.mockResolvedValue(vi.fn());
    // Asked, and the scope closed before the listener could be registered.
    const early = effectScope();
    const first = early.run(() => useNativeEvent("probe", vi.fn()))!;
    const asking = first();
    early.stop();
    expect(await asking).toBe(false);
    // Asked after the scope had gone.
    const late = effectScope();
    const second = late.run(() => useNativeEvent("probe", vi.fn()))!;
    late.stop();
    expect(await second()).toBe(false);
    expect(native.listen).not.toHaveBeenCalled();
  });

  it("has the listener up before Rust is asked to join a Link session", async () => {
    const scope = effectScope();
    let up!: () => void;
    native.listen.mockImplementation(() => new Promise((resolve) => (up = () => resolve(vi.fn()))));
    native.invoke.mockResolvedValue({ enabled: true, available: true, peers: 1, phase: 0, tempo: 120, clockMicros: 1 });
    const link = scope.run(() => useLink())!;
    const joining = link.setEnabled(true, 4, 120);
    await vi.waitFor(() => expect(native.listen).toHaveBeenCalledOnce());
    // Still on its way: nothing has been asked of Rust.
    expect(native.invoke).not.toHaveBeenCalled();
    up();
    await joining;
    expect(native.invoke).toHaveBeenCalledWith("link_enable", expect.anything());
    scope.stop();
  });

  it("tries the listener again after one that failed, and opens no port without it", async () => {
    const scope = effectScope();
    native.listen.mockRejectedValueOnce(new Error("no bridge")).mockResolvedValue(vi.fn());
    native.invoke.mockResolvedValue("Device");
    const midi = scope.run(() => useMidi(vi.fn()))!;
    await midi.connect(0);
    expect(midi.error.value).toMatch(/no bridge/);
    expect(midi.connectedIndex.value).toBeNull();
    // Nothing was asked of Rust: a port opened with nobody listening would
    // look connected there and play to no one here.
    expect(native.invoke).not.toHaveBeenCalled();
    await midi.connect(0);
    expect(midi.error.value).toBe("");
    expect(midi.connectedIndex.value).toBe(0);
    expect(native.listen).toHaveBeenCalledTimes(2);
    scope.stop();
  });

  it("registers one listener for two connects started together, and delivers a message once", async () => {
    const scope = effectScope();
    const receive = vi.fn();
    const later = <T,>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), 5));
    native.listen.mockImplementation(() => later(vi.fn()));
    native.invoke.mockImplementation(() => later("Device"));
    const midi = scope.run(() => useMidi(receive))!;
    await Promise.all([midi.connect(0), midi.connect(0)]);
    expect(native.listen).toHaveBeenCalledTimes(1);
    native.listen.mock.calls[0][1]({ payload: { timestampMicros: 7 } });
    expect(receive).toHaveBeenCalledTimes(1);
    scope.stop();
  });

  it("ignores stale Link snapshots after leaving", async () => {
    const scope = effectScope();
    const receive = vi.fn();
    native.listen.mockResolvedValue(vi.fn());
    const state = { enabled: true, peers: 2, phase: 1, tempo: 123 };
    native.invoke.mockResolvedValueOnce(state).mockResolvedValueOnce({ enabled: false, peers: 0 });
    const link = scope.run(() => useLink(receive))!;
    await link.setEnabled(true, 4, 120);
    await link.setEnabled(false, 4, 120);
    native.listen.mock.calls[0][1]({ payload: state });
    expect(link.enabled.value).toBe(false);
    expect(link.peers.value).toBe(0);
    expect(receive).toHaveBeenLastCalledWith({ enabled: false, peers: 0 });
    scope.stop();
  });

  const joined = { enabled: true, available: true, peers: 0, phase: 1, tempo: 123, clockMicros: 1 };
  const left = { enabled: false, available: true, peers: 0, phase: 0, tempo: 0, clockMicros: 0 };

  it("stays off after leaving, and never comes to say nobody else is in the session", async () => {
    vi.useFakeTimers();
    const scope = effectScope();
    native.listen.mockResolvedValue(vi.fn());
    native.invoke.mockResolvedValueOnce(joined).mockResolvedValueOnce(left);
    const link = scope.run(() => useLink())!;
    await link.setEnabled(true, 4, 120);
    expect(link.status.value).toBe("joining");
    await link.setEnabled(false, 4, 120);
    // A snapshot Rust had already queued when Link was left.
    native.listen.mock.calls[0][1]({ payload: joined });
    expect(link.status.value).toBe("off");
    vi.advanceTimersByTime(ALONE_AFTER_MS + 1000);
    expect(link.status.value).toBe("off");
    scope.stop();
  });

  it("says a join refused from off was refused, with the toggle off", async () => {
    const scope = effectScope();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    native.listen.mockResolvedValue(vi.fn());
    native.invoke.mockRejectedValueOnce(new Error("invalid tempo 0"));
    const link = scope.run(() => useLink())!;
    await link.setEnabled(true, 4, 0);
    expect(link.enabled.value).toBe(false);
    expect(link.status.value).toBe("refused");
    expect(link.refused.value).toBe("invalid tempo 0");
    // And one that Rust answers without switching on.
    native.invoke.mockResolvedValueOnce(left);
    await link.setEnabled(true, 4, 120);
    expect(link.status.value).toBe("refused");
    expect(link.refused.value).toBe("Link did not switch on");
    scope.stop();
  });

  it("leaves the toggle on when a new bar length or a leave is refused while joined", async () => {
    const scope = effectScope();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const receive = vi.fn();
    native.listen.mockResolvedValue(vi.fn());
    native.invoke.mockResolvedValueOnce({ ...joined, peers: 1 });
    const link = scope.run(() => useLink(receive))!;
    await link.setEnabled(true, 4, 120);
    native.invoke.mockRejectedValueOnce(new Error("invalid quantum 0"));
    await link.setEnabled(true, 0, 120);
    native.invoke.mockRejectedValueOnce(new Error("busy"));
    await link.setEnabled(false, 4, 120);
    // Rust changed nothing, so Melodable is still in the session: the toggle
    // says so, and goes on hearing what the session does.
    expect(link.enabled.value).toBe(true);
    expect(link.status.value).toBe("joined");
    expect(link.refused.value).toBeNull();
    native.listen.mock.calls[0][1]({ payload: { ...joined, peers: 2 } });
    expect(link.peers.value).toBe(2);
    expect(receive).toHaveBeenLastCalledWith({ ...joined, peers: 2 });
    scope.stop();
  });
});
