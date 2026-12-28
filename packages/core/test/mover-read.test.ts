import { beforeEach, describe, expect, it } from "vitest";
import { applySchema, getItemStates, getMoverNotes, refreshState, writeHour, type Db } from "../src/db/index.js";
import { pgliteDb } from "../src/testing.js";
import type { ItemPoint } from "../src/types.js";

const HOUSE = 1;
const HOUR = 3600_000;
const NOW = new Date("2026-12-21T12:00:00Z");

let db: Db;
beforeEach(async () => {
  db = await pgliteDb();
  await applySchema(db);
});

/** Six days of hourly prices up to NOW; `price(ago)` is the price `ago` hours before NOW. */
async function seed(prices: Record<number, (ago: number) => number>) {
  for (let ago = 6 * 24; ago >= 0; ago--) {
    const hour = new Date(NOW.getTime() - ago * HOUR);
    const points = new Map<number, ItemPoint>(Object.entries(prices).map(([id, p]) => [Number(id), { market: p(ago), low: p(ago), quantity: 100, auctions: 1 }]));
    await writeHour(db, { houseId: HOUSE, kind: "items", hour, lastModified: hour, points });
  }
  await refreshState(db, HOUSE, NOW);
}
const live = (id: number, itemId: number, commodity: boolean) =>
  db.query("INSERT INTO listing_live (house_id, id, item_id, unit_price, quantity, band, commodity) VALUES ($1, $2, $3, 100, 5, 3, $4)", [HOUSE, id, itemId, commodity]);
const sale = (itemId: number, day: string, units: number, value: number, house = HOUSE) =>
  db.query("INSERT INTO sale_daily (item_id, house_id, day, sold_units, sold_value, left_early, ran_out) VALUES ($1, $2, $3::date, $4, $5, 0, 0)", [itemId, house, day, units, value]);
const notesFor = async (ids: number[]) => getMoverNotes(db, HOUSE, await getItemStates(db, HOUSE, ids));

describe("getMoverNotes", () => {
  it("says how long each move has held", async () => {
    await seed({ 1: (ago) => (ago < 1 ? 23000 : 3000), 2: (ago) => (ago <= 30 ? 23000 : 3000), 3: (ago) => (ago <= 5 ? 1000 : 9000) });
    const notes = await notesFor([1, 2, 3]);
    expect(notes.get(1)).toMatchObject({ heldHours: 0, since: NOW });
    expect(notes.get(2)).toMatchObject({ heldHours: 30, since: new Date(NOW.getTime() - 30 * HOUR) });
    expect(notes.get(3)).toMatchObject({ heldHours: 5 });
  });

  it("counts sales from the day the move started, for items sold in stacks", async () => {
    await seed({ 1: (ago) => (ago <= 30 ? 23000 : 3000), 2: (ago) => (ago <= 30 ? 23000 : 3000), 3: (ago) => (ago <= 30 ? 23000 : 3000) });
    await live(10, 1, true);
    await live(11, 2, true);
    await live(12, 3, true);
    await sale(1, "2026-12-19", 500, 500 * 3000); // the day before the move
    await sale(1, "2026-12-20", 4, 4 * 22000);
    await sale(1, "2026-12-21", 6, 6 * 23000);
    await sale(1, "2026-12-21", 999, 999, 2); // another house
    await sale(2, "2026-12-20", 10, 10 * 3100); // bought at the old price
    const notes = await notesFor([1, 2, 3]);
    expect(notes.get(1)!.sales).toEqual({ units: 10, avgPrice: 22600, atMovedPrice: true });
    expect(notes.get(2)!.sales).toEqual({ units: 10, avgPrice: 3100, atMovedPrice: false });
    expect(notes.get(3)!.sales).toEqual({ units: 0, avgPrice: null, atMovedPrice: false });
  });

  it("leaves sales unknown for items not sold in stacks", async () => {
    await seed({ 1: (ago) => (ago <= 3 ? 23000 : 3000) });
    await live(10, 1, false);
    expect((await notesFor([1])).get(1)).toMatchObject({ heldHours: 3, sales: null });
  });

  it("still reports the hold when the sales tables are missing or broken", async () => {
    await seed({ 1: (ago) => (ago <= 3 ? 23000 : 3000) });
    await db.query("DROP TABLE sale_daily");
    expect((await notesFor([1])).get(1)).toMatchObject({ heldHours: 3, sales: null });
  });

  it("is empty for no items", async () => {
    expect((await getMoverNotes(db, HOUSE, [])).size).toBe(0);
  });
});
