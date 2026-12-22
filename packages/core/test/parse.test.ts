import { describe, expect, test } from "vitest";
import { parseSnapshot, SnapshotShapeError } from "../src/parse.js";
import items from "./fixtures/house-items.json" with { type: "json" };
import commodities from "./fixtures/house-commodities.json" with { type: "json" };
import empty from "./fixtures/house-empty.json" with { type: "json" };
import emptyCommodities from "./fixtures/house-empty-commodities.json" with { type: "json" };

const good = (i: number) => ({ id: i, item: { id: 100 + i }, buyout: 500, quantity: 1 });

describe("parseSnapshot", () => {
  test("item snapshot: one listing per fixture row, first row read by hand", () => {
    const listings = parseSnapshot(items);
    expect(listings).toHaveLength(198);
    // fixture row 0: { item: { id: 264128 }, buyout: 20000, quantity: 1 }
    expect(listings[0]).toEqual({ itemId: 264128, unitPrice: 20000, quantity: 1, hasVariant: false });
  });

  test("commodity snapshot uses unit_price and quantity", () => {
    const listings = parseSnapshot(commodities);
    expect(listings).toHaveLength(200);
    // fixture row 0: { item: { id: 5114 }, quantity: 2, unit_price: 199 }
    expect(listings[0]).toEqual({ itemId: 5114, unitPrice: 199, quantity: 2, hasVariant: false });
  });

  test("a stacked buyout is divided into a rounded per-unit price", () => {
    const body = { auctions: [{ id: 1, item: { id: 7 }, buyout: 1000, quantity: 3 }] };
    expect(parseSnapshot(body)[0]).toMatchObject({ unitPrice: Math.round(1000 / 3), quantity: 3 });
  });

  test("a fractional unit_price is rounded to a whole copper amount", () => {
    const body = { auctions: [{ id: 1, item: { id: 7 }, unit_price: 199.5, quantity: 2 }] };
    expect(parseSnapshot(body)[0]!.unitPrice).toBe(200);
  });

  test("the largest int4 price is accepted", () => {
    const body = { auctions: [{ id: 1, item: { id: 7 }, unit_price: 2_147_483_647, quantity: 1 }] };
    expect(parseSnapshot(body)[0]!.unitPrice).toBe(2_147_483_647);
  });

  test("bid-only listings have no unit price", () => {
    const bidOnly = items.auctions.map((a, i) => [a, i] as const).filter(([a]) => !("buyout" in a));
    expect(bidOnly).toHaveLength(3);
    const listings = parseSnapshot(items);
    for (const [, i] of bidOnly) expect(listings[i]!.unitPrice).toBeNull();
  });

  test("bonus_lists or modifiers mark a variant; context alone does not", () => {
    const listings = parseSnapshot(items);
    expect(listings.filter((l) => l.hasVariant)).toHaveLength(39); // counted by hand from the fixture
    expect(listings.slice(0, 190).filter((l) => l.hasVariant)).toHaveLength(34);
    expect(listings.slice(190, 193).every((l) => l.hasVariant)).toBe(true); // modifiers (bid-only rows)
    expect(listings.slice(193, 196).every((l) => !l.hasVariant)).toBe(true); // context only
    expect(listings.slice(196).every((l) => l.hasVariant)).toBe(true); // bonus_lists + modifiers
  });

  test("a body with no auctions key is an empty snapshot", () => {
    expect(parseSnapshot(empty)).toEqual([]);
    expect(parseSnapshot(emptyCommodities)).toEqual([]);
    expect(parseSnapshot({ auctions: [] })).toEqual([]);
  });

  test.each(["oops", null, undefined, 42, [], { auctions: "nope" }, { auctions: {} }])(
    "malformed body %j throws SnapshotShapeError",
    (body) => {
      expect(() => parseSnapshot(body)).toThrow(SnapshotShapeError);
    },
  );

  test("individual malformed listings are skipped, not fatal (at most 1%)", () => {
    const auctions = Array.from({ length: 100 }, (_, i) => good(i));
    auctions[10] = { id: 0, item: {} as { id: number }, buyout: 500, quantity: 1 };
    const listings = parseSnapshot({ auctions });
    expect(listings).toHaveLength(99);
    expect(listings.some((l) => l.itemId === 110)).toBe(false);
  });

  test("more than 1% skipped means the API shape changed and throws", () => {
    const auctions = Array.from({ length: 100 }, (_, i) => good(i));
    auctions[10] = { id: 0, item: {} as { id: number }, buyout: 500, quantity: 1 };
    auctions[20] = { id: 0, item: { id: 5 }, buyout: 500, quantity: 0 };
    expect(() => parseSnapshot({ auctions })).toThrow(SnapshotShapeError);
  });

  test.each([
    ["missing item", { id: 1, buyout: 5, quantity: 1 }],
    ["fractional item id", { id: 1, item: { id: 1.5 }, buyout: 5, quantity: 1 }],
    ["zero quantity", { id: 1, item: { id: 1 }, buyout: 5, quantity: 0 }],
    ["fractional quantity", { id: 1, item: { id: 1 }, buyout: 5, quantity: 1.5 }],
    ["negative buyout", { id: 1, item: { id: 1 }, buyout: -5, quantity: 1 }],
    ["string buyout", { id: 1, item: { id: 1 }, buyout: "5", quantity: 1 }],
    ["zero unit_price", { id: 1, item: { id: 1 }, unit_price: 0, quantity: 1 }],
    ["buyout that rounds to zero per unit", { id: 1, item: { id: 1 }, buyout: 1, quantity: 3 }],
    ["unit_price that rounds to zero", { id: 1, item: { id: 1 }, unit_price: 0.4, quantity: 1 }],
    ["unit_price beyond int4", { id: 1, item: { id: 1 }, unit_price: 3_000_000_000, quantity: 1 }],
    ["buyout per unit beyond int4", { id: 1, item: { id: 1 }, buyout: 3_000_000_000, quantity: 1 }],
    ["null row", null],
  ])("skips a listing with %s", (_name, bad) => {
    const auctions = [...Array.from({ length: 199 }, (_, i) => good(i)), bad];
    expect(parseSnapshot({ auctions })).toHaveLength(199);
  });
});
