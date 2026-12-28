import { beforeEach, describe, expect, it } from "vitest";
import { applySchema, getSaleStats, type Db } from "../src/db/index.js";
import { pgliteDb } from "../src/testing.js";

const HOUSE = 113;
const NOW = new Date("2026-12-28T00:30:00Z");

let db: Db;
beforeEach(async () => {
  db = await pgliteDb();
  await applySchema(db);
});

const add = (itemId: number, house: number, day: string, n: [number, number, number, number]) =>
  db.query("INSERT INTO sale_daily (item_id, house_id, day, sold_units, sold_value, left_early, ran_out) VALUES ($1, $2, $3::date, $4, $5, $6, $7)", [itemId, house, day, ...n]);

describe("getSaleStats", () => {
  it("sums the days inside the window as numbers, per item and house", async () => {
    await add(1, HOUSE, "2026-12-28", [2, 100, 1, 3]);
    await add(1, HOUSE, "2026-12-22", [5, 200, 2, 4]); // 6 days old: still inside
    await add(1, HOUSE, "2026-12-21", [1000, 1000, 1000, 1000]); // exactly 7 days old
    await add(1, HOUSE, "2026-12-01", [1000, 1000, 1000, 1000]);
    await add(2, HOUSE, "2026-12-27", [0, 0, 0, 12]);
    await add(1, 2, "2026-12-27", [1000, 1000, 1000, 1000]);
    await add(3, HOUSE, "2026-12-27", [1, 1, 1, 1]); // not asked for
    const stats = await getSaleStats(db, HOUSE, [1, 2, 4], NOW);
    expect([...stats.keys()].sort()).toEqual([1, 2]);
    expect(stats.get(1)).toStrictEqual({ soldUnits: 7, soldValue: 300, leftEarly: 3, ranOut: 7, ranOutDays: 2 });
    expect(stats.get(2)).toStrictEqual({ soldUnits: 0, soldValue: 0, leftEarly: 0, ranOut: 12, ranOutDays: 1 });
  });
  it("is empty for no items", async () => {
    expect((await getSaleStats(db, HOUSE, [], NOW)).size).toBe(0);
  });
  it("is empty while the collector has not created the table", async () => {
    await db.query("DROP TABLE sale_daily");
    expect((await getSaleStats(db, HOUSE, [1], NOW)).size).toBe(0);
  });
  it("passes other errors on", async () => {
    await db.query("ALTER TABLE sale_daily DROP COLUMN ran_out");
    await expect(getSaleStats(db, HOUSE, [1], NOW)).rejects.toThrow();
  });
});
