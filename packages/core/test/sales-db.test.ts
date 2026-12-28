import { beforeEach, describe, expect, it } from "vitest";
import { applySchema, pruneSales, syncListings, type Db } from "../src/db/index.js";
import { diffListings, type SaleListing } from "../src/sales.js";
import { pgliteDb } from "../src/testing.js";

const HOUSE = 113;
const at = (iso: string) => new Date(`2026-12-${iso}:00Z`);
const listing = (over: Partial<SaleListing> = {}): SaleListing => ({ id: 1, itemId: 100, unitPrice: 40, quantity: 10, band: 2, ...over });

let db: Db;
beforeEach(async () => {
  db = await pgliteDb();
  await applySchema(db);
});

const sync = (snapshotAt: Date, listings: SaleListing[], commodity = true) => syncListings(db, { houseId: HOUSE, commodity, snapshotAt, listings });
const live = async (commodity = true) =>
  (
    await db.query<{ id: number; quantity: number; band: number }>(
      "SELECT id::float8 AS id, quantity, band FROM listing_live WHERE house_id = $1 AND commodity = $2 ORDER BY id",
      [HOUSE, commodity],
    )
  ).rows;
const daily = async () =>
  (
    await db.query(
      "SELECT item_id, day::text AS day, sold_units, sold_value::int AS sold_value, left_early, ran_out FROM sale_daily ORDER BY day, item_id",
    )
  ).rows;
const mark = async () => (await db.query<{ snapshot_at: Date }>("SELECT snapshot_at FROM listing_mark WHERE commodity")).rows[0]?.snapshot_at.toISOString();

const first = [listing(), listing({ id: 2, band: 0 })];
const second = [listing({ quantity: 7, band: 1 }), listing({ id: 3 })];

describe("syncListings", () => {
  it("takes the first sync as a baseline", async () => {
    expect(await sync(at("28T10:00"), first)).toEqual({ recorded: false, reason: "baseline", sold: 0, leftEarly: 0, ranOut: 0, added: 2, removed: 0 });
    expect(await daily()).toEqual([]);
    expect(await live()).toEqual([{ id: 1, quantity: 10, band: 2 }, { id: 2, quantity: 10, band: 0 }]);
    expect(await mark()).toBe("2026-12-28T10:00:00.000Z");
  });

  it("records events within the gap and leaves the live set equal to the snapshot", async () => {
    await sync(at("28T10:00"), first);
    expect(await sync(at("28T11:00"), second)).toEqual({ recorded: true, reason: "recorded", sold: 3, leftEarly: 0, ranOut: 10, added: 1, removed: 1 });
    expect(await daily()).toEqual([{ item_id: 100, day: "2026-12-28", sold_units: 3, sold_value: 120, left_early: 0, ran_out: 10 }]);
    expect(await live()).toEqual([{ id: 1, quantity: 7, band: 1 }, { id: 3, quantity: 10, band: 2 }]);
    expect(await mark()).toBe("2026-12-28T11:00:00.000Z");
  });

  it.each([
    ["28T11:30", true],
    ["28T11:31", false],
  ])("allows a gap of at most 90 minutes (%s)", async (when, recorded) => {
    await sync(at("28T10:00"), first);
    expect((await sync(at(when), second)).recorded).toBe(recorded);
  });

  it("records nothing across a 3 hour gap but still replaces the live set", async () => {
    await sync(at("28T10:00"), first);
    expect(await sync(at("28T13:00"), second)).toEqual({ recorded: false, reason: "gap", sold: 0, leftEarly: 0, ranOut: 0, added: 1, removed: 1 });
    expect(await daily()).toEqual([]);
    expect((await live()).map((l) => l.id)).toEqual([1, 3]);
    expect(await mark()).toBe("2026-12-28T13:00:00.000Z");
  });

  it.each(["28T10:00", "28T09:00"])("does nothing for a snapshot that is not newer (%s)", async (when) => {
    await sync(at("28T10:00"), first);
    expect(await sync(at(when), second)).toEqual({ recorded: false, reason: "stale", sold: 0, leftEarly: 0, ranOut: 0, added: 0, removed: 0 });
    expect((await live()).map((l) => l.id)).toEqual([1, 2]);
    expect(await mark()).toBe("2026-12-28T10:00:00.000Z");
    expect(await daily()).toEqual([]);
  });

  it("keeps the two kinds apart", async () => {
    await sync(at("28T10:00"), first);
    await sync(at("28T10:00"), [listing({ id: 50, itemId: 200, quantity: 1 })], false);
    await sync(at("28T11:00"), [listing({ id: 51, itemId: 200, quantity: 1 })], false);
    expect((await live()).map((l) => l.id)).toEqual([1, 2]);
    expect((await live(false)).map((l) => l.id)).toEqual([51]);
    expect(await daily()).toEqual([{ item_id: 200, day: "2026-12-28", sold_units: 0, sold_value: 0, left_early: 1, ran_out: 0 }]);
  });

  it("adds up two syncs of one day and starts a new row after midnight UTC", async () => {
    await sync(at("28T22:00"), [listing()]);
    await sync(at("28T22:30"), [listing({ quantity: 8 })]);
    await sync(at("28T23:30"), [listing({ quantity: 5 })]);
    await sync(at("29T00:30"), [listing({ quantity: 4 })]);
    expect(await daily()).toEqual([
      { item_id: 100, day: "2026-12-28", sold_units: 5, sold_value: 200, left_early: 0, ran_out: 0 },
      { item_id: 100, day: "2026-12-29", sold_units: 1, sold_value: 40, left_early: 0, ran_out: 0 },
    ]);
  });

  it("round-trips an id above 2^31 through insert, update and delete", async () => {
    const id = 5_000_000_000;
    await sync(at("28T10:00"), [listing({ id })]);
    await sync(at("28T11:00"), [listing({ id, quantity: 9 })]);
    expect(await live()).toEqual([{ id, quantity: 9, band: 2 }]);
    expect((await sync(at("28T12:00"), [])).removed).toBe(1);
    expect(await live()).toEqual([]);
  });

  it("writes more rows than one chunk holds", async () => {
    const many = Array.from({ length: 25_000 }, (_, i) => listing({ id: i + 1, itemId: i + 1 }));
    await sync(at("28T10:00"), many);
    expect((await sync(at("28T11:00"), many.map((l) => ({ ...l, quantity: 9 })))).sold).toBe(25_000);
    const { rows } = await db.query("SELECT (SELECT count(*) FROM listing_live WHERE quantity = 9)::int AS live, (SELECT sum(sold_units) FROM sale_daily)::int AS sold");
    expect(rows[0]).toEqual({ live: 25_000, sold: 25_000 });
  });

  it("leaves everything untouched when a write fails", async () => {
    await sync(at("28T10:00"), first);
    const before = await live();
    const failing: Db = {
      ...db,
      tx: (fn) =>
        db.tx((tx) =>
          fn({ ...tx, query: (sql, params) => (sql.includes("INSERT INTO listing_mark") ? Promise.reject(new Error("mark down")) : tx.query(sql, params)) }),
        ),
    };
    await expect(syncListings(failing, { houseId: HOUSE, commodity: true, snapshotAt: at("28T11:00"), listings: second })).rejects.toThrow("mark down");
    expect(await daily()).toEqual([]);
    expect(await live()).toEqual(before);
    expect(await mark()).toBe("2026-12-28T10:00:00.000Z");
  });

  it("removes more listings than one chunk holds", async () => {
    const many = Array.from({ length: 25_000 }, (_, i) => listing({ id: i + 1, itemId: i + 1 }));
    await sync(at("28T10:00"), many);
    expect(await sync(at("28T11:00"), many.slice(0, 13_000))).toMatchObject({ reason: "recorded", removed: 12_000, leftEarly: 120_000 });
    const { rows } = await db.query("SELECT (SELECT count(*) FROM listing_live)::int AS live, (SELECT sum(left_early) FROM sale_daily)::int AS gone");
    expect(rows[0]).toEqual({ live: 13_000, gone: 120_000 });
  });

  it("records nothing when the snapshot shrank below half, but still replaces the live set", async () => {
    await sync(at("28T10:00"), [1, 2, 3, 4].map((id) => listing({ id })));
    expect(await sync(at("28T11:00"), [listing({ quantity: 1 })])).toEqual({
      recorded: false, reason: "shrunk", sold: 0, leftEarly: 0, ranOut: 0, added: 0, removed: 3,
    });
    expect(await daily()).toEqual([]);
    expect(await live()).toEqual([{ id: 1, quantity: 1, band: 2 }]);
    expect(await mark()).toBe("2026-12-28T11:00:00.000Z");
  });

  it("still records when exactly half is left", async () => {
    await sync(at("28T10:00"), first);
    expect(await sync(at("28T11:00"), [listing()])).toMatchObject({ reason: "recorded", ranOut: 10 });
  });

  it("changes nothing once the deadline has passed", async () => {
    await sync(at("28T10:00"), first);
    const before = await live();
    const late = { houseId: HOUSE, commodity: true, snapshotAt: at("28T11:00"), listings: second, deadline: new Date(Date.now() - 1) };
    await expect(syncListings(db, late)).rejects.toThrow("sales sync ran out of time");
    expect(await live()).toEqual(before);
    expect(await mark()).toBe("2026-12-28T10:00:00.000Z");
    expect(await daily()).toEqual([]);
    await expect(pruneSales(db, at("28T10:00"), late.deadline)).rejects.toThrow("sales sync ran out of time");
  });

  it("can sync twice inside one transaction", async () => {
    await db.tx(async (tx) => {
      await syncListings(tx, { houseId: HOUSE, commodity: true, snapshotAt: at("28T10:00"), listings: first });
      await syncListings(tx, { houseId: HOUSE, commodity: true, snapshotAt: at("28T11:00"), listings: second });
    });
    expect((await live()).map((l) => l.id)).toEqual([1, 3]);
  });

  it.each([1, 2, 3])("does in SQL what diffListings does (seed %i)", async (seed) => {
    let state = seed;
    const random = (n: number) => {
      state = (state * 48_271) % 2_147_483_647;
      return state % n;
    };
    const make = (id: number): SaleListing => ({
      id,
      itemId: 1 + random(40),
      unitPrice: 1 + random(100_000),
      quantity: 1 + random(200),
      band: random(4) as SaleListing["band"],
    });
    const kinds = [true, false].map((commodity, k) => {
      const prev = Array.from({ length: 300 }, (_, i) => make(k * 10_000 + i + 1));
      const kept = prev.flatMap((l) => {
        const fate = random(10);
        if (fate < 2) return [];
        if (fate === 2) return [{ ...l, quantity: Math.max(1, l.quantity - 1 - random(50)) }];
        if (fate === 3) return [{ ...l, quantity: l.quantity + 1 + random(5) }];
        if (fate === 4) return [{ ...l, band: random(4) as SaleListing["band"] }];
        if (fate === 5) return [{ ...l, unitPrice: l.unitPrice + 1 }];
        if (fate === 6) return [{ ...l, quantity: Math.max(1, l.quantity - 1), unitPrice: l.unitPrice + 1, band: 0 as const }];
        return [l];
      });
      const next = [...kept, ...Array.from({ length: 50 }, (_, i) => make(k * 10_000 + 1_000 + i))];
      return { commodity, prev, next, diff: diffListings(prev, next, { commodity }) };
    });

    for (const { commodity, prev } of kinds) await sync(at("28T10:00"), prev, commodity);
    for (const { commodity, next, diff } of kinds) {
      await db.query("DELETE FROM sale_daily");
      const total = (key: "soldUnits" | "leftEarly" | "ranOut") => diff.events.reduce((n, e) => n + e[key], 0);
      expect(await sync(at("28T11:00"), next, commodity)).toEqual({
        recorded: true,
        reason: "recorded",
        sold: total("soldUnits"),
        leftEarly: total("leftEarly"),
        ranOut: total("ranOut"),
        added: diff.added.length,
        removed: diff.removed.length,
      });
      const events = await db.query(
        `SELECT item_id AS "itemId", sold_units AS "soldUnits", sold_value::float8 AS "soldValue", left_early AS "leftEarly", ran_out AS "ranOut"
           FROM sale_daily ORDER BY item_id`,
      );
      expect(events.rows).toEqual([...diff.events].sort((a, b) => a.itemId - b.itemId));
    }

    for (const { commodity, prev, diff } of kinds) {
      const expected = new Map(prev.map((l) => [l.id, l]));
      for (const id of diff.removed) expected.delete(id);
      for (const l of [...diff.changed, ...diff.added]) expected.set(l.id, l);
      const { rows } = await db.query(
        `SELECT id::float8 AS id, item_id AS "itemId", unit_price::float8 AS "unitPrice", quantity, band
           FROM listing_live WHERE commodity = $1 ORDER BY id`,
        [commodity],
      );
      expect(rows).toEqual([...expected.values()].sort((a, b) => a.id - b.id));
    }
  });
});

describe("pruneSales", () => {
  it("removes rows older than 90 days", async () => {
    await db.query(
      `INSERT INTO sale_daily (item_id, house_id, day, sold_units, sold_value, left_early, ran_out)
       SELECT 1, $1, $2::date - n, 0, 0, 0, 0 FROM unnest(ARRAY[0, 90, 91, 200]) AS n`,
      [HOUSE, "2026-12-28"],
    );
    expect(await pruneSales(db, at("28T10:00"))).toEqual({ deletedRows: 2 });
    expect((await db.query<{ age: number }>("SELECT '2026-12-28'::date - day AS age FROM sale_daily ORDER BY 1")).rows.map((r) => r.age)).toEqual([0, 90]);
  });
});
