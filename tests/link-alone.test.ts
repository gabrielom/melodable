import { effectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLink } from "../src/composables/useLink";
import { ALONE_AFTER_MS } from "../src/engine/link-status";

/**
 * The toggle coming to say nobody else is in the session (handoff 16b).
 *
 * `link-status.test.ts` pins the rule on times handed to it. What makes the
 * toggle change by itself is a timer in `useLink`: Rust's snapshots say the
 * same thing thirty times a second, so nothing else would ever move it.
 */
const native = vi.hoisted(() => ({ listen: vi.fn(), invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: native.listen }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));

const alone = { enabled: true, available: true, peers: 0, phase: 1, tempo: 123, clockMicros: 1 };
const push = (s: unknown) => native.listen.mock.calls[0][1]({ payload: s });

describe("a Link session with nobody else in it", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    native.listen.mockResolvedValue(vi.fn());
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function joined() {
    const scope = effectScope();
    native.invoke.mockResolvedValueOnce(alone);
    const link = scope.run(() => useLink())!;
    await link.setEnabled(true, 4, 120);
    return { link, scope };
  }

  it("is joining at first, and says alone once the wait is over, by itself", async () => {
    const { link, scope } = await joined();
    expect(link.status.value).toBe("joining");
    vi.advanceTimersByTime(ALONE_AFTER_MS - 100);
    expect(link.status.value).toBe("joining");
    // No snapshot, no click: only time.
    vi.advanceTimersByTime(200);
    expect(link.status.value).toBe("alone");
    scope.stop();
  });

  it("gets there with snapshots arriving all the while, each saying the same", async () => {
    const { link, scope } = await joined();
    for (let t = 0; t < ALONE_AFTER_MS + 200; t += 33) {
      vi.advanceTimersByTime(33);
      push(alone);
    }
    expect(link.status.value).toBe("alone");
    scope.stop();
  });

  it("starts the wait again when someone comes and goes", async () => {
    const { link, scope } = await joined();
    vi.advanceTimersByTime(ALONE_AFTER_MS + 100);
    push({ ...alone, peers: 1 });
    expect(link.status.value).toBe("joined");
    push(alone);
    expect(link.status.value).toBe("joining");
    vi.advanceTimersByTime(ALONE_AFTER_MS + 100);
    expect(link.status.value).toBe("alone");
    scope.stop();
  });

  it("does not start the wait again for a new bar length", async () => {
    const { link, scope } = await joined();
    vi.advanceTimersByTime(ALONE_AFTER_MS + 100);
    native.invoke.mockResolvedValueOnce(alone);
    await link.setEnabled(true, 3, 120);
    expect(link.status.value).toBe("alone");
    scope.stop();
  });

  it("forgets a refusal at the next join that works", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const scope = effectScope();
    const link = scope.run(() => useLink())!;
    native.invoke.mockRejectedValueOnce("invalid tempo 0");
    await link.setEnabled(true, 4, 0);
    expect(link.status.value).toBe("refused");
    native.invoke.mockResolvedValueOnce({ ...alone, peers: 1 });
    await link.setEnabled(true, 4, 120);
    expect(link.status.value).toBe("joined");
    expect(link.refused.value).toBeNull();
    scope.stop();
  });
});
