import { describe, expect, it } from "vitest";
import { diffListings, parseListings, type SaleListing } from "../src/sales.js";

const row = (over: Record<string, unknown> = {}) => ({ id: 1, item: { id: 100 }, quantity: 5, time_left: "LONG", unit_price: 40, ...over });
const listing = (over: Partial<SaleListing> = {}): SaleListing => ({ id: 1, itemId: 100, unitPrice: 40, quantity: 10, band: 2, ...over });
const commodity = { commodity: true };

describe("parseListings", () => {
  it("reads the commodity shape and every band", () => {
    const auctions = ["SHORT", "MEDIUM", "LONG", "VERY_LONG"].map((time_left, i) => row({ id: i + 1, time_left }));
    expect(parseListings({ auctions }).map((l) => l.band)).toEqual([0, 1, 2, 3]);
    expect(parseListings({ auctions: [row()] })).toEqual([{ id: 1, itemId: 100, unitPrice: 40, quantity: 5, band: 2 }]);
  });

  it("reads the item shape, taking buyout as the unit price", () => {
    expect(parseListings({ auctions: [row({ unit_price: undefined, buyout: 900, quantity: 1 })] })[0]).toMatchObject({ unitPrice: 900, quantity: 1 });
  });

  it.each([
    ["no price", { unit_price: undefined }],
    ["zero price", { unit_price: 0 }],
    ["infinite price", { unit_price: Infinity }],
    ["text price", { unit_price: "40" }],
    ["zero quantity", { quantity: 0 }],
    ["fractional quantity", { quantity: 1.5 }],
    ["quantity beyond int4", { quantity: 3_000_000_000 }],
    ["unknown time_left", { time_left: "FOREVER" }],
    ["inherited key as time_left", { time_left: "toString" }],
    ["no id", { id: undefined }],
    ["no item", { item: null }],
    ["item id beyond int4", { item: { id: 3_000_000_000 } }],
  ])("skips a row with %s", (_name, over) => {
    expect(parseListings({ auctions: [row(over), row({ id: 2 })] }).map((l) => l.id)).toEqual([2]);
  });

  it("skips non-object rows without throwing", () => {
    expect(parseListings({ auctions: [null, 3, "x", []] })).toEqual([]);
  });

  it("keeps the first of a duplicate id", () => {
    expect(parseListings({ auctions: [row(), row({ quantity: 9 })] }).map((l) => l.quantity)).toEqual([5]);
  });

  it.each([null, "x", {}, { auctions: "nope" }])("gives nothing for %j", (body) => {
    expect(parseListings(body)).toEqual([]);
  });
});

describe("diffListings", () => {
  it("counts a partial sale at the previous unit price", () => {
    const d = diffListings([listing()], [listing({ quantity: 7, unitPrice: 99 })], commodity);
    expect(d.events).toEqual([{ itemId: 100, soldUnits: 3, soldValue: 120, leftEarly: 0, ranOut: 0 }]);
    expect(d.changed).toEqual([listing({ quantity: 7, unitPrice: 99 })]);
    expect([d.added, d.removed]).toEqual([[], []]);
  });

  it.each([
    [0, 0, 10],
    [1, 0, 10],
    [2, 10, 0],
    [3, 10, 0],
  ] as const)("a vanish from band %i gives leftEarly %i and ranOut %i", (band, leftEarly, ranOut) => {
    const d = diffListings([listing({ band })], [], commodity);
    expect(d.events).toEqual([{ itemId: 100, soldUnits: 0, soldValue: 0, leftEarly, ranOut }]);
    expect(d.removed).toEqual([1]);
  });

  it("treats a quantity increase as a change, not an event", () => {
    const d = diffListings([listing()], [listing({ quantity: 12 })], commodity);
    expect(d.events).toEqual([]);
    expect(d.changed).toEqual([listing({ quantity: 12 })]);
  });

  it("treats a band-only change as a change, and no change as nothing", () => {
    expect(diffListings([listing()], [listing({ band: 1 })], commodity)).toMatchObject({ events: [], changed: [listing({ band: 1 })] });
    expect(diffListings([listing()], [listing()], commodity)).toEqual({ events: [], removed: [], added: [], changed: [] });
  });

  it("adds a new listing", () => {
    expect(diffListings([listing()], [listing(), listing({ id: 2 })], commodity)).toMatchObject({ events: [], added: [listing({ id: 2 })] });
  });

  it("never counts sold units for a non-commodity", () => {
    const d = diffListings([listing()], [listing({ quantity: 3 })], { commodity: false });
    expect(d.events).toEqual([]);
    expect(d.changed).toHaveLength(1);
  });

  it("aggregates the listings of one item", () => {
    const prev = [listing(), listing({ id: 2, unitPrice: 50 }), listing({ id: 3 }), listing({ id: 4, band: 0 }), listing({ id: 5, itemId: 200 })];
    const next = [listing({ quantity: 9 }), listing({ id: 2, unitPrice: 50, quantity: 8 }), listing({ id: 5, itemId: 200 })];
    expect(diffListings(prev, next, commodity).events).toEqual([{ itemId: 100, soldUnits: 3, soldValue: 140, leftEarly: 10, ranOut: 10 }]);
  });

  it("adds everything and reports nothing against an empty previous set", () => {
    const next = [listing(), listing({ id: 2 })];
    expect(diffListings([], next, commodity)).toEqual({ events: [], removed: [], added: next, changed: [] });
  });
});
