import { describe, expect, it } from "vitest";
import { ingredientPrice, priceCraft, type CraftItemState, type Timing } from "../src/craft.js";

const NOW = new Date("2026-12-22T10:00:00Z");
const base = { quality: 1, latestMarket: null, latestLow: null, latestQty: null, latestAt: null, vendorPrice: null };
const product: CraftItemState = { ...base, id: 2454, name: "Elixir", latestLow: 1000, latestMarket: 1100, latestQty: 40, latestAt: NOW };
const earthroot: CraftItemState = { ...base, id: 2449, name: "Earthroot", latestMarket: 300, latestLow: 290, latestAt: NOW };
const silverleaf: CraftItemState = { ...base, id: 765, name: "Silverleaf", latestMarket: 100, latestLow: 95, latestAt: NOW };
const vial: CraftItemState = { ...base, id: 3371, name: "Empty Vial", vendorPrice: 20 };
const missing: Timing = { missing: "history" };

type Input = Parameters<typeof priceCraft>[0];
function input(over: { items?: CraftItemState[]; recipe?: Partial<Input["recipe"]>; stale?: boolean; timings?: Input["timings"] } = {}): Input {
  const items = over.items ?? [product, earthroot, silverleaf, vial];
  return {
    recipe: {
      id: 1, professionId: 171, name: "Elixir", craftedItemId: 2454, craftedQuantity: 1,
      reagents: [{ itemId: 2449, quantity: 1 }, { itemId: 765, quantity: 1 }, { itemId: 3371, quantity: 1 }],
      ...over.recipe,
    },
    items: new Map(items.map((i) => [i.id, i])),
    timings: over.timings ?? new Map(),
    listedAnchor: NOW,
    stale: over.stale ?? false,
  };
}

describe("ingredientPrice", () => {
  it("uses the auction price of a vendor item when it is listed for less, and never the vendor price of an item off the list", () => {
    expect(ingredientPrice({ ...vial, latestMarket: 15, latestAt: NOW }, true)).toEqual({ unitPrice: 15, source: "auction" });
    expect(ingredientPrice({ ...earthroot, vendorPrice: 80 }, false)).toBeNull();
  });
  it("takes the vendor price when it is cheaper than the listing, or the item is not listed", () => {
    expect(ingredientPrice({ ...vial, latestMarket: 50, latestAt: NOW }, true)).toEqual({ unitPrice: 20, source: "vendor" });
    expect(ingredientPrice(vial, false)).toEqual({ unitPrice: 20, source: "vendor" });
  });
  it("falls back to the market price when a vendor item has no positive vendor price", () => {
    expect(ingredientPrice({ ...vial, vendorPrice: null, latestMarket: 15 }, true)).toEqual({ unitPrice: 15, source: "auction" });
    expect(ingredientPrice({ ...vial, vendorPrice: 0, latestMarket: 15 }, true)).toEqual({ unitPrice: 15, source: "auction" });
    expect(ingredientPrice({ ...vial, vendorPrice: null }, false)).toBeNull();
  });
  it("prices a listed non-vendor item at market", () => {
    expect(ingredientPrice(earthroot, true)).toEqual({ unitPrice: 300, source: "auction" });
  });
});

describe("priceCraft", () => {
  it("prices a craft from auction and vendor ingredients", () => {
    const c = priceCraft(input());
    expect([c.cost, c.saleValue, c.profit, c.marginPct, c.reason]).toEqual([420, 950, 530, 126, null]);
    expect(c.ingredients.map((i) => [i.itemId, i.unitPrice, i.source])).toEqual([[2449, 300, "auction"], [765, 100, "auction"], [3371, 20, "vendor"]]);
  });

  it("gives no numbers when the product is not listed", () => {
    const c = priceCraft(input({ items: [{ ...product, latestAt: new Date(NOW.getTime() - 2 * 3600_000) }, earthroot, silverleaf, vial] }));
    expect([c.cost, c.saleValue, c.profit, c.marginPct]).toEqual([420, null, null, null]);
    expect(c.reason).toEqual({ kind: "product-unlisted" });
  });

  it("names the first ingredient without a price, also when Blizzard has no name for it", () => {
    const c = priceCraft(input({ items: [product, earthroot, { ...silverleaf, latestAt: new Date(NOW.getTime() - 5 * 3600_000) }, vial] }));
    expect([c.cost, c.profit]).toEqual([null, null]);
    expect(c.reason).toEqual({ kind: "no-price", itemId: 765, name: "Silverleaf" });
    const unknown = priceCraft(input({ items: [product, earthroot, vial] }));
    expect(unknown.reason).toEqual({ kind: "no-price", itemId: 765, name: null });
    expect(unknown.ingredients[1]).toMatchObject({ itemId: 765, name: null, quality: null, unitPrice: null, source: null });
  });

  it("lets an unlisted product take precedence over a missing price", () => {
    const c = priceCraft(input({ items: [{ ...product, latestAt: null }, earthroot, vial] }));
    expect(c.reason).toEqual({ kind: "product-unlisted" });
    expect(c.cost).toBeNull();
  });

  it("multiplies by crafted quantity and floors after the cut", () => {
    const c = priceCraft(input({ items: [{ ...product, latestLow: 333 }, earthroot, silverleaf, vial], recipe: { craftedQuantity: 2.5 } }));
    expect(c.saleValue).toBe(790);
    expect(c.craftedQuantity).toBe(2.5);
  });

  it("has no margin when the cost is zero, and treats a zero or null lowest buyout as unlisted", () => {
    const free = priceCraft(input({ recipe: { reagents: [] } }));
    expect([free.cost, free.saleValue, free.profit, free.marginPct]).toEqual([0, 950, 950, null]);
    for (const latestLow of [0, null]) {
      const c = priceCraft(input({ items: [{ ...product, latestLow }, earthroot, silverleaf, vial] }));
      expect([c.saleValue, c.profit, c.marginPct, c.reason]).toEqual([null, null, null, { kind: "product-unlisted" }]);
    }
  });

  it("flags a product with fewer than three units listed as thin, without changing its numbers", () => {
    const well = priceCraft(input());
    expect([well.listedQty, well.thin]).toEqual([40, false]);
    for (const [latestQty, thin] of [[1, true], [2, true], [3, false]] as const) {
      const c = priceCraft(input({ items: [{ ...product, latestQty }, earthroot, silverleaf, vial] }));
      expect([c.listedQty, c.thin]).toEqual([latestQty, thin]);
      expect([c.saleValue, c.profit]).toEqual([950, 530]);
    }
    const unknown = priceCraft(input({ items: [{ ...product, latestQty: null }, earthroot, silverleaf, vial] }));
    expect([unknown.listedQty, unknown.thin]).toEqual([null, false]);
  });

  it("has no listed quantity for a product that is not listed, or in a stale house", () => {
    const unlisted = priceCraft(input({ items: [{ ...product, latestQty: 1, latestAt: new Date(NOW.getTime() - 2 * 3600_000) }, earthroot, silverleaf, vial] }));
    expect([unlisted.listedQty, unlisted.thin]).toEqual([null, false]);
    const stale = priceCraft(input({ items: [{ ...product, latestQty: 1 }, earthroot, silverleaf, vial], stale: true }));
    expect([stale.listedQty, stale.thin]).toEqual([null, false]);
  });

  it("shows nothing when the house is stale", () => {
    const c = priceCraft(input({ stale: true }));
    expect([c.cost, c.saleValue, c.profit, c.marginPct]).toEqual([null, null, null, null]);
    expect(c.reason).toEqual({ kind: "stale" });
    expect(c.ingredients.map((i) => i.unitPrice)).toEqual([null, null, null]);
  });

  it("sells at the product's peak and buys at the dip of the costliest auction ingredient", () => {
    const timings = new Map<number, { best: Timing; worst: Timing }>([
      [2454, { best: { block: 54 }, worst: { block: 1 } }],
      [2449, { best: { block: 30 }, worst: { block: 9 } }],
      [765, { best: { block: 31 }, worst: { block: 20 } }],
    ]);
    const c = priceCraft(input({ timings }));
    expect(c.sell).toEqual({ block: 54 });
    expect(c.buy).toEqual({ block: 9 });
    expect(c.ingredients.map((i) => i.buy)).toEqual([{ block: 9 }, { block: 20 }, { missing: "vendor" }]);
  });

  it("breaks a tie for the costliest ingredient by recipe order", () => {
    const timings = new Map<number, { best: Timing; worst: Timing }>([
      [2449, { best: missing, worst: { block: 9 } }],
      [765, { best: missing, worst: { block: 20 } }],
    ]);
    const c = priceCraft(input({ items: [product, { ...earthroot, latestMarket: 100 }, silverleaf, vial], timings }));
    expect(c.buy).toEqual({ block: 9 });
  });

  it("reports missing history or pattern as given", () => {
    const timings = new Map<number, { best: Timing; worst: Timing }>([
      [2454, { best: { missing: "pattern" }, worst: missing }],
      [2449, { best: missing, worst: { missing: "pattern" } }],
    ]);
    const c = priceCraft(input({ timings }));
    expect(c.sell).toEqual({ missing: "pattern" });
    expect(c.ingredients[0]!.buy).toEqual({ missing: "pattern" });
    expect(c.ingredients[1]!.buy).toEqual(missing); // no entry → history
    const none = priceCraft(input());
    expect(none.sell).toEqual(missing);
    expect(none.buy).toEqual(missing);
  });

  it("has a vendor buy timing when every ingredient is bought from the vendor, or there are none", () => {
    const c = priceCraft(input({ recipe: { reagents: [{ itemId: 3371, quantity: 2 }] } }));
    expect(c.buy).toEqual({ missing: "vendor" });
    expect(c.ingredients[0]!.buy).toEqual({ missing: "vendor" });
    expect(c.cost).toBe(40);
    expect(priceCraft(input({ recipe: { reagents: [] } })).buy).toEqual({ missing: "vendor" });
  });

  it("keeps an unlisted non-vendor ingredient's own timing, and uses the first non-vendor one when none is priced", () => {
    const timings = new Map<number, { best: Timing; worst: Timing }>([[765, { best: missing, worst: { block: 20 } }]]);
    const c = priceCraft(input({ items: [product, earthroot, { ...silverleaf, latestAt: null }, vial], timings, recipe: { reagents: [{ itemId: 765, quantity: 1 }, { itemId: 3371, quantity: 1 }] } }));
    expect(c.ingredients.map((i) => [i.source, i.buy])).toEqual([[null, { block: 20 }], ["vendor", { missing: "vendor" }]]);
    expect(c.buy).toEqual({ block: 20 });
  });

  it("decides the timing source as if the house were not stale", () => {
    const timings = new Map<number, { best: Timing; worst: Timing }>([[2449, { best: missing, worst: { block: 9 } }]]);
    const c = priceCraft(input({ stale: true, timings }));
    expect(c.ingredients.map((i) => i.unitPrice)).toEqual([null, null, null]);
    expect(c.ingredients.map((i) => i.buy)).toEqual([{ block: 9 }, missing, { missing: "vendor" }]);
    expect(c.buy).toEqual({ block: 9 });
  });

  it("counts a listed market price only when above 0", () => {
    expect(ingredientPrice({ ...earthroot, latestMarket: 0 }, true)).toBeNull();
  });
});
