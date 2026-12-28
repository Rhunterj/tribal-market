import { describe, expect, it } from "vitest";
import type { Craft } from "@tribal-market/core";
import { craftTag, gearTag, groupByProfession, LISTING_NOTE, parseProfessionIds, profitText, reasonText, salePriceNote, thinTag, timingText, visibleCrafts } from "./crafts";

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
  profit,
  marginPct: null,
  salePrice: null,
  gear: false,
  productQty: null,
  thin: false,
  sale: null,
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

describe("gearTag", () => {
  it("tags only gear", () => {
    expect(gearTag({ ...craft(1, 1, 1), gear: true })).toEqual({ text: "Asking price", title: "Gear is listed at prices that often do not sell" });
    expect(gearTag(craft(1, 1, 1))).toBeNull();
  });
});

describe("thinTag", () => {
  it("tags a thin non-gear product with its count", () => {
    expect(thinTag({ ...craft(1, 1, 1), productQty: 5, thin: true })).toEqual({ text: "Thin market", title: "Only 5 listed: the price is one or two sellers' asking price" });
  });
  it("is absent for gear, deep markets and unknown quantities", () => {
    expect(thinTag({ ...craft(1, 1, 1), productQty: 5, thin: true, gear: true })).toBeNull();
    expect(thinTag({ ...craft(1, 1, 1), productQty: 20 })).toBeNull();
    expect(thinTag(craft(1, 1, 1))).toBeNull();
  });
});

describe("salePriceNote", () => {
  it("notes only a sale value taken from the typical price", () => {
    expect(salePriceNote({ ...craft(1, 1, 1), salePrice: "typical" })).toEqual({ text: "14-day typical", title: "The current lowest listing is above this item's usual price" });
    expect(salePriceNote({ ...craft(1, 1, 1), salePrice: "current" })).toBeNull();
    expect(salePriceNote(craft(1, 1, 1))).toBeNull();
  });
});

describe("craftTag", () => {
  const base = craft(1, 1, 1);
  const gear = { gear: true };
  const thin = { thin: true, productQty: 5 };
  const sells = { sale: { kind: "sells", soldUnits: 1200, avgPrice: 4100 } } as const;
  const dead = { sale: { kind: "dead", ranOut: 34 } } as const;

  it("puts Rarely sells first", () => {
    expect(craftTag({ ...base, ...gear, ...thin, ...dead })).toEqual({ tone: "warn", text: "Rarely sells", title: "34 listed units ran out, probably unsold, in the last 7 days" });
  });
  it("puts Sells above the gear tag", () => {
    expect(craftTag({ ...base, ...gear, ...thin, ...sells })).toEqual({ tone: "good", text: "Sells", title: "At least 1,200 sold in the last 7 days, about 41s each" });
  });
  it("then tags gear, then a thin market", () => {
    expect(craftTag({ ...base, ...gear, ...thin })).toEqual({ tone: "muted", text: "Asking price", title: "Gear is listed at prices that often do not sell" });
    expect(craftTag({ ...base, ...thin })).toEqual({ tone: "muted", text: "Thin market", title: "Only 5 listed: the price is one or two sellers' asking price" });
  });
  it("is null when there is nothing to say", () => expect(craftTag(base)).toBeNull());
});

describe("LISTING_NOTE", () => {
  it("says profit comes from listings and what Sells means", () =>
    expect(LISTING_NOTE).toBe('Profit uses listing prices, not sales. "Sells" means confirmed purchases were seen; gear, thin markets and unusual prices are marked.'));
});
