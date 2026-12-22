import { describe, expect, test } from "vitest";
import { reduceListings } from "../src/reduce.js";
import { parseSnapshot } from "../src/parse.js";
import commodities from "./fixtures/house-commodities.json" with { type: "json" };
import items from "./fixtures/house-items.json" with { type: "json" };
import type { Listing } from "../src/types.js";

const L = (itemId: number, unitPrice: number | null, quantity: number, hasVariant = false): Listing => ({
  itemId,
  unitPrice,
  quantity,
  hasVariant,
});

describe("reduceListings", () => {
  test("market price is the weighted mean of the cheapest 15% of units", () => {
    // 100 units: 10 @ 100, 10 @ 200, 80 @ 1000 -> cheapest 15 units = 10@100 + 5@200
    const p = reduceListings([L(1, 100, 10), L(1, 200, 10), L(1, 1000, 80)]).get(1)!;
    expect(p).toEqual({ market: 133, low: 100, quantity: 100, auctions: 3 });
  });

  test("input order does not matter", () => {
    const p = reduceListings([L(1, 1000, 80), L(1, 200, 10), L(1, 100, 10)]).get(1)!;
    expect(p).toEqual({ market: 133, low: 100, quantity: 100, auctions: 3 });
  });

  test("a single unit is its own market price", () => {
    expect(reduceListings([L(2, 500, 1)]).get(2)!.market).toBe(500);
  });

  test("15% is rounded up to at least one unit", () => {
    // 3 units -> ceil(0.45) = 1 unit -> the cheapest
    expect(reduceListings([L(3, 10, 1), L(3, 90, 2)]).get(3)!.market).toBe(10);
  });

  test("listings without a buyout are ignored entirely", () => {
    expect(reduceListings([L(4, null, 5), L(4, 70, 2)]).get(4)).toEqual({ market: 70, low: 70, quantity: 2, auctions: 1 });
    expect(reduceListings([L(5, null, 5)]).has(5)).toBe(false);
  });

  test("variant listings are dropped", () => {
    expect(reduceListings([L(6, 100, 1, true)]).has(6)).toBe(false);
    expect(reduceListings([L(6, 100, 1, true), L(6, 300, 1)]).get(6)).toEqual({
      market: 300,
      low: 300,
      quantity: 1,
      auctions: 1,
    });
  });

  test("fixture data reduces to integer prices", () => {
    const points = [...reduceListings([...parseSnapshot(items), ...parseSnapshot(commodities)]).values()];
    expect(points.length).toBeGreaterThan(0);
    for (const p of points) {
      expect(Number.isInteger(p.low)).toBe(true);
      expect(Number.isInteger(p.market)).toBe(true);
    }
  });

  test("keeps items separate and handles an empty input", () => {
    const m = reduceListings([L(1, 10, 1), L(2, 20, 1)]);
    expect([...m.keys()].sort()).toEqual([1, 2]);
    expect(reduceListings([]).size).toBe(0);
  });

  test("scales to a real snapshot: 300,000 listings across 6,000 items", () => {
    const listings: Listing[] = [];
    for (let i = 0; i < 300_000; i++) listings.push(L(i % 6000, 1 + ((i * 7919) % 10_000), 1 + (i % 5)));
    const result = reduceListings(listings);
    expect(result.size).toBe(6000);
  });
});
