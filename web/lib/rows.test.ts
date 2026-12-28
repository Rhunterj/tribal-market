import { describe, expect, it } from "vitest";
import type { ItemSummary } from "@tribal-market/core/db";
import { toRow } from "./rows";

const LAST_HOUR = new Date("2026-12-22T10:00:00Z");
const base: ItemSummary = {
  id: 1,
  name: "Thing",
  quality: 2,
  icon: null,
  latestMarket: 1200,
  latestLow: 1100,
  latestQty: 30,
  latestAt: LAST_HOUR,
  median14: 1000,
  daysOfData: 5,
  hoursListed14d: 100,
};
const house = { dataHour: LAST_HOUR, stateHour: LAST_HOUR, hoursObserved14d: 120 };
const NOW = new Date("2026-12-22T10:30:00Z");

describe("toRow", () => {
  it("adds the verdict and percentage", () => {
    const row = toRow(base, house, NOW);
    expect(row.verdict).toBe("good");
    expect(row.pct).toBeCloseTo(0.2, 10);
    expect(row.name).toBe("Thing");
  });
  it("gives no percentage when data is insufficient", () => {
    expect(toRow({ ...base, daysOfData: 1 }, house, NOW)).toMatchObject({ verdict: "insufficient", pct: null });
  });
  it("gives no verdict or percentage for a thin market", () => {
    expect(toRow({ ...base, latestQty: 3 }, house, NOW)).toMatchObject({ verdict: "insufficient", pct: null, latestQty: 3 });
  });
  it("gives no verdict or percentage for an item missing from the latest snapshot", () => {
    expect(toRow({ ...base, latestAt: new Date("2026-12-14T10:00:00Z") }, house, NOW)).toMatchObject({ verdict: "unlisted", pct: null });
  });
  it("gives no verdict or percentage when the house's data is stale", () => {
    expect(toRow(base, house, new Date("2026-12-23T11:00:00Z"))).toMatchObject({ verdict: "stale", pct: null, latestMarket: 1200 });
  });
});
