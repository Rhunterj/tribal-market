import { describe, expect, it } from "vitest";
import { parseProfessionIds, reasonText, timingText } from "./crafts";

describe("timingText", () => {
  it("labels a block as day and hours", () => {
    expect(timingText({ block: 54 })).toBe("Sun 18-21");
    expect(timingText({ block: 9 })).toBe("Tue 03-06");
  });
  it("explains missing timing", () => {
    expect(timingText({ missing: "history" })).toBe("Not enough history");
    expect(timingText({ missing: "pattern" })).toBe("No clear pattern");
  });
});

describe("reasonText", () => {
  it("covers each kind", () => {
    expect(reasonText({ kind: "product-unlisted" })).toBe("Product not listed");
    expect(reasonText({ kind: "stale" })).toBe("Data is too old");
    expect(reasonText({ kind: "no-price", itemId: 765, name: "Silverleaf" })).toBe("No price for Silverleaf");
    expect(reasonText({ kind: "no-price", itemId: 765, name: null })).toBe("No price for Item #765");
  });
});

describe("parseProfessionIds", () => {
  it("keeps positive ints once", () => expect(parseProfessionIds("171,185,x,-1,171")).toEqual([171, 185]));
  it("handles missing input", () => expect(parseProfessionIds(null)).toEqual([]));
  it("allows at most 20", () => {
    const raw = Array.from({ length: 30 }, (_, i) => i + 1).join(",");
    expect(parseProfessionIds(raw)).toHaveLength(20);
  });
});
