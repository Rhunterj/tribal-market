import { describe, expect, it } from "vitest";
import type { ItemSummary } from "@wowah/core/db";
import { toRow } from "./rows";

const base: ItemSummary = {
  id: 1,
  name: "Thing",
  quality: 2,
  icon: null,
  latestMarket: 1200,
  latestLow: 1100,
  latestQty: 3,
  latestAt: new Date("2026-12-22T10:00:00Z"),
  median14: 1000,
  daysOfData: 5,
  hoursListed14d: 100,
};

describe("toRow", () => {
  it("adds the verdict and percentage", () => {
    const row = toRow(base, 120);
    expect(row.verdict).toBe("good");
    expect(row.pct).toBeCloseTo(0.2, 10);
    expect(row.name).toBe("Thing");
  });
  it("gives no percentage when data is insufficient", () => {
    expect(toRow({ ...base, daysOfData: 1 }, 120)).toMatchObject({ verdict: "insufficient", pct: null });
  });
});
