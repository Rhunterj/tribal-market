import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config.js";
import { applySchema, getAddonRows, getHouseInfo, getItemDetail, getItemStates, getMovers, refreshState, snapshotAtSeconds, searchItems, upsertItems, writeHour, type Db } from "../src/db/index.js";
import { isHouseStale } from "../src/verdict.js";
import { pgliteDb } from "../src/testing.js";
import type { ItemPoint } from "../src/types.js";

const HOUSE = 1;
const NOW = new Date("2026-12-21T12:00:00Z");
const HOUR = 3600_000;
const pt = (market: number, quantity = 100): ItemPoint => ({ market, low: market - 1, quantity, auctions: 1 });

/** Writes every hour from `from` (inclusive) up to NOW's hour (inclusive); `price(id, hoursBeforeNow)` returns undefined for a gap. */
async function seedHours(db: Db, from: Date, ids: number[], price: (id: number, ago: number) => number | undefined) {
  const end = Math.floor(NOW.getTime() / HOUR) * HOUR;
  for (let t = from.getTime(); t <= end; t += HOUR) {
    const ago = (end - t) / HOUR;
    const points = new Map<number, ItemPoint>();
    for (const id of ids) {
      const p = price(id, ago);
      if (p !== undefined) points.set(id, pt(p));
    }
    await writeHour(db, { houseId: HOUSE, kind: "items", hour: new Date(t), lastModified: new Date(t), points });
  }
}

const daysAgo = (n: number) => new Date(Math.floor(NOW.getTime() / (24 * HOUR)) * 24 * HOUR - n * 24 * HOUR);

async function fixture(): Promise<Db> {
  const db = await pgliteDb();
  await applySchema(db);
  await upsertItems(db, [
    { id: 13468, name: "Black Lotus", quality: 4, icon: "lotus" },
    { id: 13463, name: "Dreamfoil", quality: 1, icon: null },
    { id: 2589, name: "Linen Cloth", quality: 1, icon: null },
    { id: 7000, name: "Holy_Water 100%", quality: 1, icon: null },
  ]);
  // 100 (no item row): 6 days; 13468 spikes up in the last hours; 13463 dips; 2589 only 2 days; 7000 barely moves.
  await seedHours(db, daysAgo(6), [100, 13468, 13463, 7000], (id, ago) => {
    if (id === 13468) return ago < 6 ? 15000 : 10000; // +50%
    if (id === 13463) return ago < 6 ? 8000 : 10000; // -20%
    if (id === 100) return ago < 6 ? 11000 : 10000; // +10%
    return ago < 6 ? 101000 : 100000; // 7000: +1%, all but flat, still a 10 s move
  });
  await seedHours(db, daysAgo(1), [2589], () => 300);
  await refreshState(db, HOUSE, NOW);
  return db;
}

/** hour_log gets `n` more hours without any price data, as when one snapshot kind fails while the other succeeds. */
async function logHoursAhead(db: Db, n: number) {
  for (let i = 1; i <= n; i++) {
    await db.query("INSERT INTO hour_log (house_id, hour) VALUES ($1, $2::timestamptz)", [HOUSE, new Date(NOW.getTime() + i * HOUR).toISOString()]);
  }
}

describe("getHouseInfo", () => {
  it("reports the observed range and the 14-day hour count", async () => {
    const db = await fixture();
    const info = await getHouseInfo(db, HOUSE, NOW);
    expect(info.firstHour).toEqual(daysAgo(6));
    expect(info.lastHour).toEqual(new Date("2026-12-21T12:00:00Z"));
    expect(info.hoursObserved14d).toBe(6 * 24 + 13);
    expect(info.weeksOfData).toBeCloseTo((6 * 24 + 12) / 168, 5);
  });

  it("counts observed hours in the same window as item_state's listed hours, whenever it is asked", async () => {
    const db = await fixture();
    const later = await getHouseInfo(db, HOUSE, new Date(NOW.getTime() + 10 * 24 * HOUR));
    expect(later.hoursObserved14d).toBe(6 * 24 + 13);
    // 7000 is listed in every observed hour: numerator and denominator describe the same hours.
    const [flat] = await getItemStates(db, HOUSE, [7000]);
    expect(flat!.hoursListed14d).toBe(later.hoursObserved14d);
  });

  it("reports the hour the state was refreshed to (the newest latest_at) apart from the last observed hour", async () => {
    const db = await fixture();
    await logHoursAhead(db, 2);
    const info = await getHouseInfo(db, HOUSE, new Date(NOW.getTime() + 2 * HOUR));
    expect(info.lastHour).toEqual(new Date(NOW.getTime() + 2 * HOUR));
    expect(info.stateHour).toEqual(NOW);
    expect(info.dataHour).toEqual(NOW); // data age is the age of the prices, not of the last observed hour
  });

  it("falls back to the last observed hour for the data hour when there is no state at all", async () => {
    const db = await pgliteDb();
    await applySchema(db);
    await db.query("INSERT INTO hour_log (house_id, hour) VALUES ($1, $2::timestamptz)", [HOUSE, NOW.toISOString()]);
    const info = await getHouseInfo(db, HOUSE, NOW);
    expect(info).toMatchObject({ stateHour: null, dataHour: NOW });
  });

  it("lets the data age grow, and the house go stale, while hour_log advances over a frozen state", async () => {
    const db = await fixture();
    await logHoursAhead(db, 30); // writeHour keeps succeeding, refreshState keeps failing
    const later = new Date(NOW.getTime() + 30 * HOUR);
    const info = await getHouseInfo(db, HOUSE, later);
    expect(info.lastHour).toEqual(later);
    expect(info.dataHour).toEqual(NOW);
    expect(isHouseStale(info.dataHour, later)).toBe(true); // 30 h > CONFIG.staleHours
    expect(isHouseStale(info.dataHour, new Date(NOW.getTime() + CONFIG.staleHours * HOUR))).toBe(false);
    // the addon file's snapshotAt is the hour of the prices, in seconds
    expect(snapshotAtSeconds(info)).toBe(NOW.getTime() / 1000);
    expect(snapshotAtSeconds({ dataHour: null })).toBe(0);
  });

  it("is empty for an unknown house", async () => {
    const db = await fixture();
    expect(await getHouseInfo(db, 99, NOW)).toEqual({ firstHour: null, lastHour: null, stateHour: null, dataHour: null, hoursObserved14d: 0, weeksOfData: 0 });
  });
});

describe("searchItems", () => {
  it("matches case-insensitively, puts names that start with the term first, then by name, and respects the limit", async () => {
    const db = await fixture();
    expect((await searchItems(db, HOUSE, "LOTUS", 20)).map((i) => i.id)).toEqual([13468]);
    expect((await searchItems(db, HOUSE, "L", 20)).map((i) => i.name)).toEqual(["Linen Cloth", "Black Lotus", "Dreamfoil", "Holy_Water 100%"]);
    expect(await searchItems(db, HOUSE, "L", 2)).toHaveLength(2);
  });

  it("treats % and _ literally and ignores blank queries", async () => {
    const db = await fixture();
    expect((await searchItems(db, HOUSE, "y_w", 20)).map((i) => i.id)).toEqual([7000]);
    expect(await searchItems(db, HOUSE, "%", 20)).toHaveLength(1);
    expect(await searchItems(db, HOUSE, "a_b", 20)).toEqual([]);
    expect(await searchItems(db, HOUSE, "   ", 20)).toEqual([]);
  });

  it("finds a name with an apostrophe when the search uses a typographic one", async () => {
    const db = await fixture();
    await upsertItems(db, [{ id: 13468, name: "Wizard's Belt", quality: 2, icon: null }]);
    expect((await searchItems(db, HOUSE, "wizard\u2019s", 20)).map((i) => i.id)).toEqual([13468]);
    expect((await searchItems(db, HOUSE, "Wizard's", 20)).map((i) => i.id)).toEqual([13468]);
  });

  it("matches word by word, in any order, ignoring a possessive 's and apostrophes", async () => {
    const db = await fixture();
    await upsertItems(db, [
      { id: 13468, name: "Wizard Oil", quality: 1, icon: null },
      { id: 2589, name: "Lesser Wizard's Robe", quality: 2, icon: null },
    ]);
    const ids = async (q: string) => (await searchItems(db, HOUSE, q, 20)).map((i) => i.id);
    expect(await ids("Wizard's oil")).toEqual([13468]);
    expect(await ids("oil wizard")).toEqual([13468]);
    expect(await ids("wizards robe")).toEqual([2589]);
    expect(await ids("wizard")).toEqual([13468, 2589]); // "Wizard Oil" starts with the word, so it comes first
    expect(await ids("wizard zzz")).toEqual([]);
  });

  it("finds an item Blizzard has no name for by its number, as the site labels it", async () => {
    const db = await fixture();
    const ids = async (q: string) => (await searchItems(db, HOUSE, q, 20)).map((i) => i.id);
    expect(await ids("#100")).toEqual([100]);
    expect(await ids("item #100")).toEqual([100]);
    expect(await ids("item 10")).toEqual([100]);
    expect(await ids("100")).toEqual([7000, 100]); // "Holy_Water 100%" is a named match and sorts before the unnamed one
    expect(await ids("13468")).toEqual([]); // a named item is found by its name, not its number
  });

  it("only returns items tracked for the house", async () => {
    const db = await fixture();
    expect(await searchItems(db, 99, "lotus", 20)).toEqual([]);
  });
});

describe("getItemStates", () => {
  it("returns name null for an item without an item row", async () => {
    const db = await fixture();
    const [row] = await getItemStates(db, HOUSE, [100]);
    expect(row).toMatchObject({ id: 100, name: null, quality: null, icon: null, latestMarket: 11000, daysOfData: 6 });
    expect(row!.latestAt).toEqual(new Date("2026-12-21T12:00:00Z"));
  });

  it("skips unknown ids and an empty list", async () => {
    const db = await fixture();
    expect(await getItemStates(db, HOUSE, [])).toEqual([]);
    expect((await getItemStates(db, HOUSE, [13468, 424242])).map((i) => i.id)).toEqual([13468]);
  });
});

describe("getItemDetail", () => {
  it("returns one hourly entry per hour of the window, null where nothing was listed", async () => {
    const db = await fixture();
    const d = (await getItemDetail(db, HOUSE, 2589, NOW))!;
    expect(d.summary.name).toBe("Linen Cloth");
    expect(d.hourly).toHaveLength(CONFIG.hourlyRetentionDays * 24 + 1);
    expect(d.hourly[0]!.t).toBe(Date.UTC(2026, 10, 21, 12));
    expect(d.hourly.at(-1)!.t).toBe(Date.UTC(2026, 11, 21, 12));
    expect(d.hourly[0]).toEqual({ t: Date.UTC(2026, 10, 21, 12), market: null, low: null, qty: null });
    expect(d.hourly.at(-1)).toEqual({ t: Date.UTC(2026, 11, 21, 12), market: 300, low: 299, qty: 100 });
    expect(d.hourly.filter((h) => h.market !== null)).toHaveLength(24 + 13);
    expect(d.daily.map((r) => r.day)).toEqual(["2026-12-20", "2026-12-21"]);
    expect(d.daily[0]).toEqual({ day: "2026-12-20", low: 300, typical: 300, high: 300, avgQty: 100 });
    expect(d.rhythm).toBeNull();
  });

  it("returns an item that has a name but no state, with empty series", async () => {
    const db = await fixture();
    await upsertItems(db, [{ id: 555, name: "Fresh Item", quality: 2, icon: null }]);
    const d = (await getItemDetail(db, HOUSE, 555, NOW))!;
    expect(d.summary).toMatchObject({ id: 555, name: "Fresh Item", latestMarket: null, daysOfData: 0 });
    expect(d.daily).toEqual([]);
  });

  it("is null for an unknown id", async () => {
    const db = await fixture();
    expect(await getItemDetail(db, HOUSE, 424242, NOW)).toBeNull();
  });
});

describe("getAddonRows", () => {
  it("omits items with too little data and uses latest market and 14-day median", async () => {
    const db = await fixture();
    const { rows, house } = await getAddonRows(db, HOUSE, NOW);
    expect(house.hoursObserved14d).toBe(6 * 24 + 13);
    expect(rows.map((r) => r.id).sort((a, b) => a - b)).toEqual([100, 7000, 13463, 13468]);
    const lotus = rows.find((r) => r.id === 13468)!;
    expect(lotus).toMatchObject({ market: 15000, best: null, worst: null });
    expect(lotus.median).toBe(10000);
    expect(lotus.nl).toBe(9999); // the fixture's lowest buyout is market - 1
    expect(rows.find((r) => r.id === 7000)!.nl).toBe(99999);
  });

  it("still works, with null nl, against an item_state table that lacks median_low14 (web deployed before the collector's first run)", async () => {
    const db = await fixture();
    await db.query("ALTER TABLE item_state DROP COLUMN median_low14");
    const { rows } = await getAddonRows(db, HOUSE, NOW);
    expect(rows.map((r) => r.id).sort((a, b) => a - b)).toEqual([100, 7000, 13463, 13468]);
    expect(rows.every((r) => r.nl === null)).toBe(true);
  });

  it("gives a null nl for an item whose state row has no lowest-buyout median", async () => {
    const db = await fixture();
    await db.query("UPDATE item_state SET median_low14 = NULL WHERE item_id = 7000");
    expect((await getAddonRows(db, HOUSE, NOW)).rows.find((r) => r.id === 7000)!.nl).toBeNull();
  });

  it("reports best and worst 3-hour blocks once there are enough weeks and a clear pattern", async () => {
    const db = await fixture();
    await db.query("INSERT INTO hour_log (house_id, hour) VALUES ($1, $2::timestamptz)", [HOUSE, "2026-11-23T00:00:00Z"]); // 4 weeks before NOW
    const ratio = (slot: number) => (Math.floor(slot / 3) === 54 ? 1.2 : Math.floor(slot / 3) === 9 ? 0.9 : 1.0);
    await db.query("INSERT INTO rhythm (item_id, house_id, ratio_sum, n) VALUES (13468, $1, $2::real[], $3::smallint[])", [
      HOUSE,
      Array.from({ length: 168 }, (_, slot) => 4 * ratio(slot)),
      Array.from({ length: 168 }, () => 4),
    ]);
    const { rows } = await getAddonRows(db, HOUSE, NOW);
    expect(rows.find((r) => r.id === 13468)).toMatchObject({ best: 54, worst: 9 });
    expect(rows.find((r) => r.id === 13463)).toMatchObject({ best: null, worst: null });
  });

  it("omits an item whose latest price is older than the house's last hour minus one hour", async () => {
    const db = await fixture();
    await seedGone(db);
    const { rows } = await getAddonRows(db, HOUSE, NOW);
    expect(rows.map((r) => r.id)).toContain(301); // gone exactly one hour: inside the tolerance
    expect(rows.map((r) => r.id)).not.toContain(300);
  });

  it("keeps items listed when hour_log is two hours ahead of every latest_at", async () => {
    const db = await fixture();
    await logHoursAhead(db, 2);
    const { rows, house } = await getAddonRows(db, HOUSE, new Date(NOW.getTime() + 2 * HOUR));
    expect(house.lastHour).toEqual(new Date(NOW.getTime() + 2 * HOUR));
    expect(rows.map((r) => r.id).sort((a, b) => a - b)).toEqual([100, 7000, 13463, 13468]);
  });

  it("leaves out a thin item, so the file carries no verdict for it, but keeps what only the movers list filters", async () => {
    const db = await moverFixture([
      { id: 901, qty: CONFIG.thinUnits - 1, latest: 20000 },
      { id: 902, qty: CONFIG.thinUnits, latest: 20000 },
      { id: 903, qty: 500, latest: 10999 },
      { id: 905, qty: 500, latest: 20000, equippable: true },
    ]);
    expect((await getAddonRows(db, HOUSE, NOW)).rows.map((r) => r.id).sort((a, b) => a - b)).toEqual([902, 903, 905]);
  });

  it("keeps items when the house is stale: the addon judges the file's age itself", async () => {
    const db = await fixture();
    const { rows } = await getAddonRows(db, HOUSE, new Date(NOW.getTime() + 3 * 24 * HOUR));
    expect(rows.map((r) => r.id).sort((a, b) => a - b)).toEqual([100, 7000, 13463, 13468]);
  });
});

/** 300: listed for most of the window but absent for the last 8 hours. 301: absent only in the last hour. */
async function seedGone(db: Db) {
  const end = Math.floor(NOW.getTime() / HOUR) * HOUR;
  for (let t = daysAgo(6).getTime(); t <= end; t += HOUR) {
    const ago = (end - t) / HOUR;
    const points = new Map<number, ItemPoint>();
    if (ago >= 8) points.set(300, pt(ago < 12 ? 5000 : 1000)); // last seen high: would be "good" if still listed
    if (ago >= 1) points.set(301, pt(1000));
    await writeHour(db, { houseId: HOUSE, kind: "commodities", hour: new Date(t), lastModified: new Date(t), points });
  }
  await refreshState(db, HOUSE, NOW);
}

/** Six days at `base` (default 10000) then six hours at `latest`, each item with its own quantity; `equippable` undefined leaves it unknown. */
async function moverFixture(items: { id: number; qty?: number; base?: number; latest: number; equippable?: boolean }[]): Promise<Db> {
  const db = await pgliteDb();
  await applySchema(db);
  await upsertItems(db, items.map((i) => ({ id: i.id, name: `Item ${i.id}`, quality: 1, icon: null, equippable: i.equippable })));
  const end = Math.floor(NOW.getTime() / HOUR) * HOUR;
  for (let t = daysAgo(6).getTime(); t <= end; t += HOUR) {
    const points = new Map(items.map((i) => [i.id, pt((end - t) / HOUR < 6 ? i.latest : (i.base ?? 10000), i.qty ?? 100)]));
    await writeHour(db, { houseId: HOUSE, kind: "items", hour: new Date(t), lastModified: new Date(t), points });
  }
  await refreshState(db, HOUSE, NOW);
  return db;
}

describe("getMovers", () => {
  const moverIds = async (db: Db) => (await getMovers(db, HOUSE, 10, NOW)).map((m) => m.id);

  it("needs at least moverMinUnits listed", async () => {
    expect(CONFIG.moverMinUnits).toBe(50);
    const db = await moverFixture([
      { id: 901, qty: 49, latest: 30000 },
      { id: 902, qty: 50, latest: 20000 },
    ]);
    expect(await moverIds(db)).toEqual([902]);
  });

  it("needs a move of at least moverMinCopper, up or down", async () => {
    expect(CONFIG.moverMinCopper).toBe(1000);
    const db = await moverFixture([
      { id: 901, latest: 10999 },
      { id: 902, latest: 11000 },
      { id: 903, latest: 9001 },
      { id: 904, latest: 9000 },
      { id: 905, base: 1, latest: 408 }, // pennies: +40700%
    ]);
    expect(await moverIds(db)).toEqual([902, 904]);
  });

  it("leaves out gear, keeps items not known to be gear, and keeps the order among the rest", async () => {
    const db = await moverFixture([
      { id: 901, latest: 90000, equippable: true },
      { id: 902, latest: 12000 },
      { id: 903, latest: 15000, equippable: false },
      { id: 904, latest: 8000 },
    ]);
    expect(await moverIds(db)).toEqual([903, 902, 904]);
  });

  it("still works against an item table without the equippable column", async () => {
    const db = await moverFixture([{ id: 901, latest: 20000 }]);
    await db.query("ALTER TABLE item DROP COLUMN equippable");
    expect(await moverIds(db)).toEqual([901]);
  });

  it("orders by absolute percentage against the norm, sufficient data only", async () => {
    const db = await fixture();
    const movers = await getMovers(db, HOUSE, 10, NOW);
    expect(movers.map((m) => m.id)).toEqual([13468, 13463, 100, 7000]);
    expect((await getMovers(db, HOUSE, 2, NOW)).map((m) => m.id)).toEqual([13468, 13463]);
  });

  it("keeps movers when hour_log is two hours ahead of every latest_at", async () => {
    const db = await fixture();
    await logHoursAhead(db, 2);
    expect((await getMovers(db, HOUSE, 10, new Date(NOW.getTime() + 2 * HOUR))).map((m) => m.id)).toEqual([13468, 13463, 100, 7000]);
  });

  it("leaves out an item whose latest_at is two hours behind the newest latest_at", async () => {
    const db = await fixture();
    await db.query("UPDATE item_state SET latest_at = latest_at - interval '2 hours' WHERE item_id = 13468");
    expect((await getMovers(db, HOUSE, 10, NOW)).map((m) => m.id)).toEqual([13463, 100, 7000]);
    expect((await getAddonRows(db, HOUSE, NOW)).rows.map((r) => r.id)).not.toContain(13468);
  });

  it("leaves out items that are not currently listed", async () => {
    const db = await fixture();
    await seedGone(db);
    expect((await getMovers(db, HOUSE, 10, NOW)).map((m) => m.id)).not.toContain(300);
  });

  it("is empty when the house's data is older than staleHours", async () => {
    const db = await fixture();
    expect(await getMovers(db, HOUSE, 10, new Date(NOW.getTime() + (CONFIG.staleHours + 1) * HOUR))).toEqual([]);
  });
});
