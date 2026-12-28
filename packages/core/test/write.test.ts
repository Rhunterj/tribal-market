import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config.js";
import { applySchema, getSnapshotMark, prune, recordNameMisses, refreshState, tableSizes, unknownItemIds, upsertItems, writeHour, type Db } from "../src/db/index.js";
import { pgliteDb } from "../src/testing.js";
import { slotOf } from "../src/slots.js";
import type { ItemPoint } from "../src/types.js";

const pt = (market: number, low = market, quantity = 10): ItemPoint => ({ market, low, quantity, auctions: 1 });
const at = (iso: string) => new Date(iso);

async function fresh(): Promise<Db> {
  const db = await pgliteDb();
  await applySchema(db);
  return db;
}

async function write(db: Db, hour: Date, points: [number, ItemPoint][], houseId = 1) {
  return writeHour(db, { houseId, kind: "items", hour, lastModified: hour, points: new Map(points) });
}

/** One writeHour per hour for `days` whole days ending the day before `endDay` (UTC). */
async function seed(db: Db, endDay: string, days: number, items: (hourIndex: number) => [number, ItemPoint][]) {
  const end = at(`${endDay}T00:00:00Z`).getTime();
  for (let h = 0; h < days * 24; h++) {
    await write(db, new Date(end - (days * 24 - h) * 3600_000), items(h));
  }
}

describe("applySchema", () => {
  it("is idempotent", async () => {
    const db = await fresh();
    await applySchema(db);
    await applySchema(db);
  });

  it("adds median_low14 to an item_state table made before the column existed, keeping its rows", async () => {
    const db = await pgliteDb();
    await db.query(
      `CREATE TABLE item_state (item_id int NOT NULL, house_id int NOT NULL, latest_market int, latest_low int, latest_qty int, latest_at timestamptz,
        median14 int, days_of_data int NOT NULL DEFAULT 0, hours_listed_14d int NOT NULL DEFAULT 0, PRIMARY KEY (item_id, house_id))`,
    );
    await db.query("INSERT INTO item_state (item_id, house_id, median14) VALUES (5, 1, 777)");
    await applySchema(db);
    await applySchema(db);
    expect((await db.query("SELECT item_id, median14, median_low14 FROM item_state")).rows).toEqual([{ item_id: 5, median14: 777, median_low14: null }]);
  });
});

describe("writeHour", () => {
  it("stores each item's price in the UTC hour slot and sets the snapshot mark", async () => {
    const db = await fresh();
    const hour = at("2026-12-21T10:00:00Z");
    const lastModified = at("2026-12-21T10:07:00Z");
    const r = await writeHour(db, { houseId: 1, kind: "items", hour, lastModified, points: new Map([[100, pt(500, 400, 7)], [200, pt(900)]]) });
    expect(r.newSlots).toBe(2);
    const { rows } = await db.query<{ item_id: number; market: (number | null)[]; low: (number | null)[]; qty: (number | null)[] }>(
      "SELECT item_id, market, low, qty FROM price_hourly WHERE day = '2026-12-21' ORDER BY item_id",
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]!.market).toHaveLength(24);
    expect(rows[0]!.market[10]).toBe(500);
    expect(rows[0]!.low[10]).toBe(400);
    expect(rows[0]!.qty[10]).toBe(7);
    expect(rows[1]!.market[10]).toBe(900);
    expect(rows[0]!.market.filter((v) => v !== null)).toHaveLength(1);
    expect(await getSnapshotMark(db, 1, "items")).toEqual(lastModified);
    expect(await getSnapshotMark(db, 1, "commodities")).toBeNull();
    expect(await getSnapshotMark(db, 2, "items")).toBeNull();
  });

  it("is idempotent: the same snapshot twice changes nothing", async () => {
    const db = await fresh();
    const items: [number, ItemPoint][] = [[100, pt(1000)]];
    await seed(db, "2026-12-21", 4, () => items);
    await refreshState(db, 1, at("2026-12-20T23:30:00Z"));
    const hour = at("2026-12-21T10:00:00Z");
    expect((await write(db, hour, [[100, pt(1200)]])).newSlots).toBe(1);
    const snap = async () => ({
      h: (await db.query("SELECT market, low, qty FROM price_hourly ORDER BY day")).rows,
      r: (await db.query("SELECT ratio_sum, n FROM rhythm")).rows,
      d: (await db.query("SELECT * FROM price_daily ORDER BY day")).rows,
    });
    const before = await snap();
    expect((await write(db, hour, [[100, pt(5000, 4000, 99)]])).newSlots).toBe(0);
    expect(await snap()).toEqual(before);
  });

  it("fills a second slot without touching the first and recomputes the daily row", async () => {
    const db = await fresh();
    await write(db, at("2026-12-21T10:00:00Z"), [[100, pt(500, 400, 10)]]);
    await write(db, at("2026-12-21T14:00:00Z"), [[100, pt(700, 650, 20)]]);
    const { rows } = await db.query<{ market: (number | null)[] }>("SELECT market FROM price_hourly");
    expect(rows[0]!.market[10]).toBe(500);
    expect(rows[0]!.market[14]).toBe(700);
    const daily = (await db.query<Record<string, number>>("SELECT low, typical, high, avg_qty, samples FROM price_daily")).rows;
    expect(daily).toEqual([{ low: 500, typical: 600, high: 700, avg_qty: 15, samples: 2 }]);
  });

  it("does not leak between houses", async () => {
    const db = await fresh();
    await write(db, at("2026-12-21T10:00:00Z"), [[100, pt(500)]], 1);
    expect((await write(db, at("2026-12-21T10:00:00Z"), [[100, pt(800)]], 2)).newSlots).toBe(1);
    expect((await db.query("SELECT 1 FROM price_hourly")).rows).toHaveLength(2);
  });

  it("handles an empty snapshot", async () => {
    const db = await fresh();
    const hour = at("2026-12-21T10:00:00Z");
    expect((await write(db, hour, [])).newSlots).toBe(0);
    expect(await getSnapshotMark(db, 1, "items")).toEqual(hour);
  });

  it("accumulates rhythm once the item has enough history", async () => {
    const db = await fresh();
    await seed(db, "2026-12-21", 4, () => [[100, pt(1000)]]);
    await refreshState(db, 1, at("2026-12-20T23:30:00Z"));
    const hour = at("2026-12-21T10:00:00Z");
    await write(db, hour, [[100, pt(1200)]]);
    const { rows } = await db.query<{ ratio_sum: number[]; n: number[] }>("SELECT ratio_sum, n FROM rhythm");
    expect(rows).toHaveLength(1);
    const slot = slotOf(hour);
    expect(rows[0]!.n).toHaveLength(168);
    expect(rows[0]!.n[slot]).toBe(1);
    expect(rows[0]!.ratio_sum[slot]).toBeCloseTo(1.2, 5);
    expect(rows[0]!.n.reduce((a, b) => a + b, 0)).toBe(1);
  });

  it("skips rhythm for an item first seen 26 hours ago, even though that spans 3 calendar days", async () => {
    const db = await fresh();
    for (let t = at("2026-12-18T23:00:00Z").getTime(); t <= at("2026-12-20T00:00:00Z").getTime(); t += 3600_000) {
      await write(db, new Date(t), [[100, pt(1000)]]);
    }
    await refreshState(db, 1, at("2026-12-20T00:30:00Z"));
    await write(db, at("2026-12-20T01:00:00Z"), [[100, pt(1200)]]);
    const { rows } = await db.query<{ n: number[] }>("SELECT n FROM rhythm");
    expect(rows.every((r) => r.n.every((v) => v === 0))).toBe(true);
  });

  it("skips rhythm with fewer than minDays of history", async () => {
    const db = await fresh();
    await seed(db, "2026-12-21", 2, () => [[100, pt(1000)]]);
    await refreshState(db, 1, at("2026-12-20T23:30:00Z"));
    await write(db, at("2026-12-21T10:00:00Z"), [[100, pt(1200)]]);
    const { rows } = await db.query<{ n: number[] }>("SELECT n FROM rhythm");
    expect(rows.every((r) => r.n.every((v) => v === 0))).toBe(true);
  });

  it("writes 3,000 items in one call", async () => {
    const db = await fresh();
    const points = new Map<number, ItemPoint>();
    for (let i = 1; i <= 3000; i++) points.set(i, pt(1000 + i));
    const r = await writeHour(db, { houseId: 1, kind: "items", hour: at("2026-12-21T10:00:00Z"), lastModified: at("2026-12-21T10:00:00Z"), points });
    expect(r.newSlots).toBe(3000);
  });
});

describe("refreshState", () => {
  it("derives median, latest, listing hours and days of data", async () => {
    const db = await fresh();
    await seed(db, "2026-12-21", 4, (h) => [[100, pt(1000, 900, 5)], ...(h < 3 ? ([[200, pt(50)]] as [number, ItemPoint][]) : [])]);
    await refreshState(db, 1, at("2026-12-20T23:30:00Z"));
    const { rows } = await db.query<Record<string, unknown>>("SELECT * FROM item_state ORDER BY item_id");
    expect(rows).toHaveLength(2);
    // First seen 2026-12-17 00:00, last hour 2026-12-20 23:00: 95 hours, so 3 whole days (not 4 calendar days).
    expect(rows[0]).toMatchObject({ item_id: 100, latest_market: 1000, latest_low: 900, latest_qty: 5, median14: 1000, hours_listed_14d: 96, days_of_data: 3 });
    expect(rows[0]!.latest_at).toEqual(at("2026-12-20T23:00:00Z"));
    expect(rows[1]).toMatchObject({ item_id: 200, hours_listed_14d: 3, median14: 50, latest_market: 50 });
  });

  it("derives the 14-day median of the hourly lowest buyout over the same window, NULL when there is none", async () => {
    const db = await fresh();
    const lows = [100, 300, 200, 10_000];
    for (let h = 0; h < 4; h++) await write(db, new Date(at("2026-12-20T00:00:00Z").getTime() + h * 3600_000), [[100, pt(1000 + h, lows[h]!)]]);
    await write(db, at("2026-12-01T00:00:00Z"), [[200, pt(500, 1)]]); // outside the 14 days ending at the last hour
    await refreshState(db, 1, at("2026-12-01T00:30:00Z")); // item 200 has a row, with a median, before it ages out
    await refreshState(db, 1, at("2026-12-20T03:30:00Z"));
    const { rows } = await db.query<Record<string, unknown>>("SELECT item_id, median14, median_low14 FROM item_state ORDER BY item_id");
    expect(rows).toEqual([
      { item_id: 100, median14: 1002, median_low14: 250 }, // (200 + 300) / 2
      { item_id: 200, median14: null, median_low14: null },
    ]);
  });

  it("counts days of data as whole days elapsed since the item's first observed hour", async () => {
    const db = await fresh();
    const daysAt = async (lastHour: string) => {
      await write(db, at(lastHour), [[100, pt(1000)]]);
      await refreshState(db, 1, at(lastHour));
      return (await db.query<{ days_of_data: number }>("SELECT days_of_data FROM item_state WHERE item_id = 100")).rows[0]!.days_of_data;
    };
    await write(db, at("2026-12-18T23:00:00Z"), [[100, pt(1000)]]);
    expect(await daysAt("2026-12-20T01:00:00Z")).toBe(1); // 26 hours, though it touches 3 UTC calendar days
    expect(await daysAt("2026-12-21T22:00:00Z")).toBe(2); // 71 hours
    expect(await daysAt("2026-12-21T23:00:00Z")).toBe(3); // exactly 72 hours
  });

  it("anchors the 14-day window at the house's last observed hour, not at the refresh time", async () => {
    const db = await fresh();
    await seed(db, "2026-12-21", 4, () => [[100, pt(1000)]]);
    await refreshState(db, 1, at("2027-01-02T23:30:00Z")); // run time well after the last hour (2026-12-20 23:00)
    const { rows } = await db.query<Record<string, unknown>>("SELECT hours_listed_14d, days_of_data FROM item_state");
    expect(rows).toEqual([{ hours_listed_14d: 96, days_of_data: 3 }]);
  });

  it("keeps a row, with cleared figures, for items with no data in the last 14 days", async () => {
    const db = await fresh();
    await write(db, at("2026-11-01T10:00:00Z"), [[100, pt(500)]]);
    await refreshState(db, 1, at("2026-11-02T00:00:00Z"));
    expect((await db.query<{ latest_market: number }>("SELECT latest_market FROM item_state")).rows[0]!.latest_market).toBe(500);
    await write(db, at("2026-12-21T00:00:00Z"), [[200, pt(900)]]);
    await refreshState(db, 1, at("2026-12-21T00:00:00Z"));
    const { rows } = await db.query<Record<string, unknown>>("SELECT * FROM item_state ORDER BY item_id");
    expect(rows).toHaveLength(2);
    // First seen 2026-11-01 10:00, last hour 2026-12-21 00:00: 49 days 14 hours.
    expect(rows[0]).toMatchObject({ item_id: 100, latest_market: null, latest_low: null, latest_qty: null, latest_at: null, median14: null, hours_listed_14d: 0, days_of_data: 49 });
  });
});

describe("refreshState session time zone", () => {
  it("counts the oldest in-window UTC day regardless of the session time zone", async () => {
    const db = await fresh();
    await write(db, at("2026-12-07T20:00:00Z"), [[100, pt(777)]]);
    await write(db, at("2026-12-21T12:00:00Z"), [[200, pt(1)]]); // the house's last observed hour
    await db.query("SET TIME ZONE 'Pacific/Kiritimati'"); // UTC+14: the old cut-off date landed on 12-08
    await refreshState(db, 1, at("2026-12-21T12:00:00Z"));
    const { rows } = await db.query<Record<string, unknown>>("SELECT median14, hours_listed_14d FROM item_state WHERE item_id = 100");
    expect(rows).toEqual([{ median14: 777, hours_listed_14d: 1 }]);
  });
});

describe("prune", () => {
  async function days(db: Db) {
    return (await db.query<{ day: string }>("SELECT day::text AS day FROM price_hourly ORDER BY day")).rows.map((r) => r.day);
  }
  async function setup() {
    const db = await fresh();
    for (const d of ["2026-11-19", "2026-11-20", "2026-11-21", "2026-12-21"]) await write(db, at(`${d}T10:00:00Z`), [[100, pt(500)]]);
    await refreshState(db, 1, at("2026-12-21T12:00:00Z"));
    return db;
  }

  it("deletes hourly days older than the retention and keeps the boundary day", async () => {
    const db = await setup();
    const dailyBefore = (await db.query("SELECT * FROM price_daily")).rows;
    const r = await prune(db, at("2026-12-21T12:00:00Z"));
    expect(CONFIG.hourlyRetentionDays).toBe(30);
    expect(r.deletedDays).toBe(2); // 11-19 (32d) and 11-20 (31d); 11-21 is exactly 30d
    expect(await days(db)).toEqual(["2026-11-21", "2026-12-21"]);
    expect((await db.query("SELECT * FROM price_daily")).rows).toEqual(dailyBefore);
    expect((await db.query("SELECT 1 FROM item_state")).rows).toHaveLength(1);
  });

  it("falls back to the default retention for non-finite values", async () => {
    const db = await setup();
    expect((await prune(db, at("2026-12-21T12:00:00Z"), Number.NaN)).deletedDays).toBe(2);
  });

  it("clamps the retention to at least 14 days", async () => {
    const db = await fresh();
    for (const d of ["2026-12-06", "2026-12-07", "2026-12-21"]) await write(db, at(`${d}T10:00:00Z`), [[100, pt(500)]]);
    const r = await prune(db, at("2026-12-21T12:00:00Z"), 5);
    expect(r.deletedDays).toBe(1); // 12-06 is 15d old; 12-07 is exactly 14d, kept
    expect(await days(db)).toEqual(["2026-12-07", "2026-12-21"]);
  });
});

describe("items", () => {
  it("lists ids known to item_state but missing from item, until upserted", async () => {
    const db = await fresh();
    await write(db, at("2026-12-21T10:00:00Z"), [[100, pt(500)], [200, pt(600)], [300, pt(700)]]);
    await refreshState(db, 1, at("2026-12-21T11:00:00Z"));
    expect(await unknownItemIds(db, 10)).toEqual([100, 200, 300]);
    expect(await unknownItemIds(db, 2)).toEqual([100, 200]);
    await upsertItems(db, [{ id: 100, name: "A", quality: 1, icon: null }, { id: 200, name: "B", quality: 2, icon: "x" }, { id: 300, name: "C", quality: 3, icon: "y" }]);
    expect(await unknownItemIds(db, 10)).toEqual([]);
    await upsertItems(db, [{ id: 100, name: "A2", quality: 4, icon: "z" }]);
    expect((await db.query<{ name: string }>("SELECT name FROM item WHERE id = 100")).rows[0]!.name).toBe("A2");
  });
});

describe("name misses", () => {
  async function seeded() {
    const db = await fresh();
    await write(db, at("2026-12-21T10:00:00Z"), [[100, pt(500)], [200, pt(600)], [300, pt(700)]]);
    await refreshState(db, 1, at("2026-12-21T11:00:00Z"));
    return db;
  }
  const t0 = at("2026-12-22T00:00:00Z");

  it("does not return a missed id within 7 days, so later ids are not crowded out", async () => {
    const db = await seeded();
    await recordNameMisses(db, [100], t0);
    expect(await unknownItemIds(db, 1, at("2026-12-28T23:00:00Z"))).toEqual([200]);
  });

  it("returns a missed id again after 7 days", async () => {
    const db = await seeded();
    await recordNameMisses(db, [100], t0);
    expect(await unknownItemIds(db, 10, at("2026-12-29T00:00:01Z"))).toEqual([100, 200, 300]);
  });

  it("is cleared when the name is stored", async () => {
    const db = await seeded();
    await recordNameMisses(db, [100, 200], t0);
    await upsertItems(db, [{ id: 100, name: "A", quality: 1, icon: null }]);
    const { rows } = await db.query<{ id: number }>("SELECT id FROM item_name_miss");
    expect(rows.map((r) => r.id)).toEqual([200]);
  });
});

describe("tableSizes", () => {
  it("reports the fifteen tables", async () => {
    const db = await fresh();
    const sizes = await tableSizes(db);
    expect(sizes.map((s) => s.table).sort()).toEqual(["hour_log", "item", "item_name_miss", "item_state", "listing_live", "listing_mark", "price_daily", "price_hourly", "recipe", "recipe_pending", "recipe_reagent", "recipe_sync", "rhythm", "sale_daily", "snapshot_mark"]);
    expect(sizes.every((s) => typeof s.bytes === "number" && s.bytes > 0)).toBe(true);
  });
});
