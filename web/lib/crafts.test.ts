import { describe, expect, it } from "vitest";
import type { Craft } from "@tribal-market/core";
import { groupByProfession, parseProfessionIds, profitText, reasonText, thinText, timingText, visibleCrafts } from "./crafts";

describe("timingText", () => {
  it("labels a block as day and hours", () => {
    expect(timingText({ block: 54 })).toBe("Sun 18-21");
    expect(timingText({ block: 9 })).toBe("Tue 03-06");
  });
  it("explains missing timing", () => {
    expect(timingText({ missing: "history" })).toBe("Not enough history");
    expect(timingText({ missing: "pattern" })).toBe("No clear pattern");
    expect(timingText({ missing: "vendor" })).toBe("—");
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

const craft = (recipeId: number, professionId: number, productId: number, profit: number | null = null): Craft => ({
  recipeId,
  professionId,
  name: `Recipe ${recipeId}`,
  productId,
  productName: null,
  productQuality: null,
  craftedQuantity: 1,
  ingredients: [],
  cost: null,
  saleValue: null,
  listedQty: null,
  thin: false,
  profit,
  marginPct: null,
  reason: null,
  sell: { missing: "history" },
  buy: { missing: "history" },
});

describe("groupByProfession", () => {
  const professions = [
    { id: 171, name: "Alchemy" },
    { id: 185, name: "Cooking" },
    { id: 333, name: "Enchanting" },
  ];
  const crafts = [craft(1, 185, 10), craft(2, 171, 11), craft(3, 185, 12), craft(4, 333, 13)];
  it("follows the selected order and keeps the order received", () => {
    const groups = groupByProfession(crafts, professions, [185, 171]);
    expect(groups.map((g) => g.profession.id)).toEqual([185, 171]);
    expect(groups[0]!.crafts.map((c) => c.recipeId)).toEqual([1, 3]);
    expect(groups[1]!.crafts.map((c) => c.recipeId)).toEqual([2]);
  });
  it("omits unselected and unknown professions", () => {
    expect(groupByProfession(crafts, professions, [333, 999]).map((g) => g.profession.id)).toEqual([333]);
  });
});

describe("visibleCrafts", () => {
  const crafts = [craft(1, 1, 10), craft(2, 1, 11), craft(3, 1, 12)];
  it("returns everything unless only known is on", () => {
    expect(visibleCrafts(crafts, new Set([11]), false)).toEqual(crafts);
  });
  it("keeps only crafts whose product is known", () => {
    expect(visibleCrafts(crafts, new Set([11, 12]), true).map((c) => c.recipeId)).toEqual([2, 3]);
    expect(visibleCrafts(crafts, new Set(), true)).toEqual([]);
  });
});

describe("profitText", () => {
  it("formats gains and losses", () => {
    expect(profitText(craft(1, 1, 1, 53000))).toBe("5g 30s");
    expect(profitText(craft(1, 1, 1, -1200))).toBe("-12s");
  });
  it("is empty without a profit", () => expect(profitText(craft(1, 1, 1, null))).toBe(""));
});

describe("thinText", () => {
  it("names the listed units of a thin product", () => {
    expect(thinText({ thin: true, listedQty: 1 })).toBe("only 1 listed");
    expect(thinText({ thin: true, listedQty: 2 })).toBe("only 2 listed");
  });
  it("is empty for a well-listed or unlisted product", () => {
    expect(thinText({ thin: false, listedQty: 40 })).toBe("");
    expect(thinText({ thin: false, listedQty: null })).toBe("");
  });
});
