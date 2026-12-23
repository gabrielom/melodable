import { describe, it, expect } from "vitest";
import { ALONE_AFTER_MS, linkStatus, linkTip } from "../src/engine/link-status";

const facts = (over: Partial<Parameters<typeof linkStatus>[0]> = {}) => ({
  enabled: false,
  peers: 0,
  refused: null,
  aloneMs: 0,
  ...over,
});

describe("what the Link toggle says (16b)", () => {
  it("is off until joined, and a refused join is not the same as never pressing it", () => {
    expect(linkStatus(facts())).toBe("off");
    expect(linkStatus(facts({ refused: "invalid tempo 0" }))).toBe("refused");
  });

  it("gives a new session a moment to find the others before calling it alone", () => {
    expect(linkStatus(facts({ enabled: true }))).toBe("joining");
    expect(linkStatus(facts({ enabled: true, aloneMs: ALONE_AFTER_MS - 1 }))).toBe("joining");
    expect(linkStatus(facts({ enabled: true, aloneMs: ALONE_AFTER_MS }))).toBe("alone");
  });

  it("is joined the moment anyone else is there, however long it waited", () => {
    expect(linkStatus(facts({ enabled: true, peers: 1, aloneMs: 60_000 }))).toBe("joined");
  });

  it("names the two usual causes when alone, where each is switched", () => {
    const tip = linkTip("alone", 0, null);
    expect(tip).toMatch(/nobody else/);
    expect(tip).toMatch(/Link switched on in Ableton/);
    expect(tip).toMatch(/Privacy & Security → Local Network/);
  });

  it("says why a join was refused, and that a click tries again", () => {
    expect(linkTip("refused", 0, "invalid tempo 0")).toBe(
      "Couldn't join the Link session (invalid tempo 0). Click to try again.",
    );
  });

  it("counts the others in words", () => {
    expect(linkTip("joined", 1, null)).toMatch(/— 1 peer\./);
    expect(linkTip("joined", 2, null)).toMatch(/— 2 peers\./);
  });
});
