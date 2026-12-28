import { describe, expect, it } from "vitest";
import { listedThinLabel, showCollectingNote, thinLabel } from "./thin";

describe("thinLabel", () => {
  it("labels a quantity under 20 with its count", () => {
    expect(thinLabel(1)).toEqual({ text: "Thin market", title: "Only 1 listed: the price is one or two sellers' asking price" });
    expect(thinLabel(19)?.title).toBe("Only 19 listed: the price is one or two sellers' asking price");
  });
  it("is null for deep or unknown quantities", () => {
    for (const q of [20, 5000, null, undefined]) expect(thinLabel(q)).toBeNull();
  });
});

describe("listedThinLabel", () => {
  it("labels only an item listed now", () => {
    expect(listedThinLabel({ verdict: "insufficient", latestQty: 5 })?.text).toBe("Thin market");
    for (const verdict of ["unlisted", "stale"] as const) expect(listedThinLabel({ verdict, latestQty: 5 })).toBeNull();
  });
});

describe("showCollectingNote", () => {
  it("shows while the weekly pattern still lacks history", () => {
    expect(showCollectingNote({ verdict: "normal", latestQty: 500 }, 2.9)).toBe(true);
    expect(showCollectingNote({ verdict: "insufficient", latestQty: 5 }, 1)).toBe(true);
  });
  it("shows for a deep market without a verdict, not for a thin one with weeks of history", () => {
    expect(showCollectingNote({ verdict: "insufficient", latestQty: 500 }, 4)).toBe(true);
    expect(showCollectingNote({ verdict: "insufficient", latestQty: 5 }, 4)).toBe(false);
    expect(showCollectingNote({ verdict: "normal", latestQty: 500 }, 4)).toBe(false);
  });
});
