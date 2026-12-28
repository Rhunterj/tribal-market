import { describe, expect, it } from "vitest";
import { applySchema, getCrafts, listProfessions, refreshState, saveRecipes, upsertItems, writeHour, type Db } from "../src/db/index.js";
import { pgliteDb } from "../src/testing.js";
import type { ItemPoint } from "../src/types.js";

const HOUSE = 1;
const NOW = new Date("2026-12-21T12:00:00Z");
const HOUR = 3600_000;
const pt = (market: number): ItemPoint => ({ market, low: market - 1, quantity: 100, auctions: 1 });

async function fixture(days: number): Promise<Db> {
  const db = await pgliteDb();
  await applySchema(db);
  await upsertItems(db, [
    { id: 2454, name: "Elixir", quality: 1, icon: null },
    { id: 2449, name: "Earthroot", quality: 1, icon: null },
    { id: 3371, name: "Empty Vial", quality: 1, icon: null, vendorPrice: 20 },
    { id: 9999, name: "Mystery", quality: 1, icon: null },
  ]);
  await saveRecipes(
    db,
    [
      { id: 1, professionId: 171, professionName: "Alchemy", name: "Profitable", craftedItemId: 2454, craftedQuantity: 1, reagents: [{ itemId: 2449, quantity: 1 }, { itemId: 3371, quantity: 1 }] },
      { id: 2, professionId: 171, professionName: "Alchemy", name: "Unpriceable", craftedItemId: 2454, craftedQuantity: 1, reagents: [{ itemId: 9999, quantity: 1 }] },
    ],
    [],
    NOW,
  );
  const end = Math.floor(NOW.getTime() / HOUR) * HOUR;
  for (let t = end - days * 24 * HOUR; t <= end; t += HOUR) {
    // a weekly pattern, so a pattern exists once there are 3 weeks
    const h = new Date(t).getUTCHours();
    const wobble = h < 12 ? 0 : 100;
    const points = new Map<number, ItemPoint>([
      [2454, pt(1000 + wobble)],
      [2449, pt(300 + wobble / 10)],
    ]);
    await writeHour(db, { houseId: HOUSE, kind: "items", hour: new Date(t), lastModified: new Date(t), points });
  }
  await refreshState(db, HOUSE, NOW);
  return db;
}

describe("listProfessions", () => {
  it("lists professions with their recipe counts", async () => {
    const db = await fixture(2);
    expect(await listProfessions(db)).toEqual([{ id: 171, name: "Alchemy", recipes: 2 }]);
  });
});

describe("getCrafts", () => {
  it("returns the profitable recipe first and the unpriceable one last", async () => {
    const db = await fixture(2);
    const { crafts, house } = await getCrafts(db, HOUSE, [171], NOW);
    expect(crafts.map((c) => c.name)).toEqual(["Profitable", "Unpriceable"]);
    expect(house.lastHour).toEqual(NOW);
    const [good, bad] = crafts;
    expect(good!.profit).not.toBeNull();
    expect(good!.cost).toBe(good!.ingredients[0]!.unitPrice! + 20);
    expect(good!.productName).toBe("Elixir");
    expect(bad!.profit).toBeNull();
    expect(bad!.reason).toEqual({ kind: "no-price", itemId: 9999, name: "Mystery" });
  });

  it("returns nothing for no professions, or one without recipes", async () => {
    const db = await fixture(2);
    expect((await getCrafts(db, HOUSE, [], NOW)).crafts).toEqual([]);
    expect((await getCrafts(db, HOUSE, [999], NOW)).crafts).toEqual([]);
  });

  it("has no timings with under 3 weeks of data", async () => {
    const db = await fixture(2);
    const { crafts } = await getCrafts(db, HOUSE, [171], NOW);
    for (const c of crafts) {
      expect(c.sell).toEqual({ missing: "history" });
      expect(c.buy).toEqual({ missing: "history" });
      for (const i of c.ingredients) expect(i.buy).toEqual(i.source === "vendor" ? { missing: "vendor" } : { missing: "history" });
    }
  });

  it("derives block timings once there are 3 weeks of data", async () => {
    const db = await fixture(22);
    const ratio = (slot: number) => (Math.floor(slot / 3) === 54 ? 1.2 : Math.floor(slot / 3) === 9 ? 0.9 : 1.0);
    for (const id of [2454, 2449]) {
      await db.query("INSERT INTO rhythm (item_id, house_id, ratio_sum, n) VALUES ($1, $2, $3::real[], $4::smallint[])", [
        id,
        HOUSE,
        Array.from({ length: 168 }, (_, slot) => 4 * ratio(slot)),
        Array.from({ length: 168 }, () => 4),
      ]);
    }
    const { crafts } = await getCrafts(db, HOUSE, [171], NOW);
    const good = crafts[0]!;
    expect(good.sell).toEqual({ block: 54 });
    expect(good.buy).toEqual({ block: 9 });
    expect(good.ingredients.map((i) => i.buy)).toEqual([{ block: 9 }, { missing: "vendor" }]);
    expect(crafts[1]!.ingredients[0]!.buy).toEqual({ missing: "pattern" }); // Mystery has no rhythm row, enough weeks
  });

  it("a stale house still reports timings: history when thin, the block when there is enough", async () => {
    const thin = await fixture(2);
    const later = new Date(NOW.getTime() + 48 * HOUR);
    const t = await getCrafts(thin, HOUSE, [171], later);
    expect(t.crafts[0]!.reason).toEqual({ kind: "stale" });
    expect(t.crafts[0]!.buy).toEqual({ missing: "history" });
  });

  // Five: the sale counts are their own query, so that a database without sale_daily still gets its crafts.
  it("runs at most five queries however many recipes there are, and returns what an unwrapped db returns", async () => {
    const db = await fixture(2);
    const extra = Array.from({ length: 6 }, (_, k) => ({ id: 10 + k, professionId: 171, professionName: "Alchemy", name: `Extra ${k}`, craftedItemId: 2454, craftedQuantity: 1, reagents: [{ itemId: 2449, quantity: k + 1 }, { itemId: 3371, quantity: 1 }] }));
    await saveRecipes(db, extra, [], NOW);
    let queries = 0;
    const counting: Db = { query: (sql, params) => (queries++, db.query(sql, params)), tx: (fn) => db.tx(fn) };
    const counted = await getCrafts(counting, HOUSE, [171], NOW);
    expect(counted.crafts).toHaveLength(8);
    expect(queries).toBeLessThanOrEqual(5);
    expect(counted).toEqual(await getCrafts(db, HOUSE, [171], NOW));
  });

  const gearOf = async (db: Db) => (await getCrafts(db, HOUSE, [171], NOW)).crafts.find((c) => c.name === "Profitable")!.gear;

  it("marks gear only when the product's item row says it is equippable", async () => {
    const db = await fixture(2);
    expect(await gearOf(db)).toBe(false); // unknown
    await upsertItems(db, [{ id: 2454, name: "Elixir", quality: 1, icon: null, equippable: false }]);
    expect(await gearOf(db)).toBe(false);
    await upsertItems(db, [{ id: 2454, name: "Elixir", quality: 1, icon: null, equippable: true }]);
    expect(await gearOf(db)).toBe(true);
  });

  it("counts a product Blizzard has no item record for as gear", async () => {
    const db = await fixture(2);
    await saveRecipes(db, [{ id: 7, professionId: 171, professionName: "Alchemy", name: "Nameless", craftedItemId: 8888, craftedQuantity: 1, reagents: [{ itemId: 3371, quantity: 1 }] }], [], NOW);
    const { crafts } = await getCrafts(db, HOUSE, [171], NOW);
    const nameless = crafts.find((c) => c.name === "Nameless")!;
    expect(nameless.productName).toBeNull();
    expect(nameless.gear).toBe(true);
  });

  it("sorts profitable non-gear, then profitable gear, then recipes without a profit", async () => {
    const db = await fixture(2);
    const recipe = (id: number, name: string, craftedItemId: number, reagent: number) => ({ id, professionId: 171, professionName: "Alchemy", name, craftedItemId, craftedQuantity: 1, reagents: [{ itemId: reagent, quantity: 1 }] });
    await saveRecipes(db, [recipe(3, "Cheap", 2449, 3371), recipe(4, "Armour", 2454, 3371), recipe(5, "Aaa unlisted", 9999, 3371)], [], NOW);
    await upsertItems(db, [{ id: 2454, name: "Elixir", quality: 1, icon: null, equippable: true }]);
    const { crafts } = await getCrafts(db, HOUSE, [171], NOW);
    // Armour and Profitable are gear (product 2454) and both earn more than Cheap, which is not.
    expect(crafts.map((c) => [c.name, c.gear])).toEqual([["Cheap", false], ["Armour", true], ["Profitable", true], ["Aaa unlisted", false], ["Unpriceable", true]]);
    expect(crafts[1]!.profit!).toBeGreaterThan(crafts[0]!.profit!);
  });

  it("sorts a profitable thin market below a less profitable deep one", async () => {
    const db = await fixture(2);
    await saveRecipes(db, [{ id: 3, professionId: 171, professionName: "Alchemy", name: "Cheap", craftedItemId: 2449, craftedQuantity: 1, reagents: [{ itemId: 3371, quantity: 1 }] }], [], NOW);
    await db.query("UPDATE item_state SET latest_qty = 5 WHERE item_id = 2454");
    const { crafts } = await getCrafts(db, HOUSE, [171], NOW);
    expect(crafts.map((c) => [c.name, c.thin, c.gear])).toEqual([["Cheap", false, false], ["Profitable", true, false], ["Unpriceable", true, false]]);
    expect(crafts[0]!.productQty).toBe(100);
    expect(crafts[1]!.profit!).toBeGreaterThan(crafts[0]!.profit!);
  });

  it("works on a database without the equippable and median_low14 columns", async () => {
    const db = await fixture(2);
    await db.query("ALTER TABLE item DROP COLUMN equippable");
    await db.query("ALTER TABLE item_state DROP COLUMN median_low14");
    const { crafts } = await getCrafts(db, HOUSE, [171], NOW);
    expect(crafts.map((c) => c.name)).toEqual(["Profitable", "Unpriceable"]);
    expect(crafts.map((c) => c.gear)).toEqual([false, false]);
    expect(crafts[0]!.salePrice).toBe("current");
  });

  it("caps the sale value at the stored 14-day median", async () => {
    const db = await fixture(2);
    await db.query("UPDATE item_state SET median_low14 = 500 WHERE item_id = 2454");
    const { crafts } = await getCrafts(db, HOUSE, [171], NOW);
    expect([crafts[0]!.saleValue, crafts[0]!.salePrice]).toEqual([475, "typical"]);
  });

  const sold = (db: Db, itemId: number, soldUnits: number, soldValue: number, ranOut: number) =>
    db.query("INSERT INTO sale_daily (item_id, house_id, day, sold_units, sold_value, left_early, ran_out) VALUES ($1, $2, '2026-12-20', $3, $4, 0, $5)", [itemId, HOUSE, soldUnits, soldValue, ranOut]);
  const cheap = { id: 3, professionId: 171, professionName: "Alchemy", name: "Cheap", craftedItemId: 2449, craftedQuantity: 1, reagents: [{ itemId: 3371, quantity: 1 }] };

  it("reports the product's sale signal", async () => {
    const db = await fixture(2);
    await saveRecipes(db, [cheap], [], NOW);
    await sold(db, 2454, 4, 4002, 0);
    const { crafts } = await getCrafts(db, HOUSE, [171], NOW);
    expect(Object.fromEntries(crafts.map((c) => [c.name, c.sale]))).toEqual({ Profitable: { kind: "sells", soldUnits: 4, avgPrice: 1000 }, Cheap: null, Unpriceable: { kind: "sells", soldUnits: 4, avgPrice: 1000 } });
  });

  it("keeps gear that is proven to sell in the top tier", async () => {
    const db = await fixture(2);
    await saveRecipes(db, [cheap], [], NOW);
    await upsertItems(db, [{ id: 2454, name: "Elixir", quality: 1, icon: null, equippable: true }]);
    await sold(db, 2454, 1, 1000, 0);
    const { crafts } = await getCrafts(db, HOUSE, [171], NOW);
    expect(crafts.map((c) => c.name)).toEqual(["Profitable", "Cheap", "Unpriceable"]);
  });

  it("drops a dead recipe below the others that have a profit", async () => {
    const db = await fixture(2);
    await saveRecipes(db, [cheap], [], NOW);
    await sold(db, 2454, 0, 0, 30);
    await db.query("INSERT INTO sale_daily (item_id, house_id, day, sold_units, sold_value, left_early, ran_out) VALUES (2454, $1, '2026-12-19', 0, 0, 0, 5)", [HOUSE]);
    const { crafts } = await getCrafts(db, HOUSE, [171], NOW);
    expect(crafts.map((c) => [c.name, c.gear, c.thin, c.sale?.kind ?? null])).toEqual([["Cheap", false, false, null], ["Profitable", false, false, "dead"], ["Unpriceable", false, false, "dead"]]);
    expect(crafts[1]!.profit!).toBeGreaterThan(crafts[0]!.profit!);
  });

  it("does not call a recipe dead when listings ran out on one day only", async () => {
    const db = await fixture(2);
    await sold(db, 2454, 0, 0, 30);
    const { crafts } = await getCrafts(db, HOUSE, [171], NOW);
    expect(crafts.map((c) => c.sale)).toEqual([null, null]);
  });

  it("keeps the recipes when the sale lookup fails", async () => {
    const db = await fixture(2);
    await db.query("ALTER TABLE sale_daily DROP COLUMN ran_out");
    const { crafts } = await getCrafts(db, HOUSE, [171], NOW);
    expect(crafts.map((c) => [c.name, c.sale])).toEqual([["Profitable", null], ["Unpriceable", null]]);
  });

  it("works before the collector has created sale_daily", async () => {
    const db = await fixture(2);
    await db.query("DROP TABLE sale_daily");
    const { crafts } = await getCrafts(db, HOUSE, [171], NOW);
    expect(crafts.map((c) => [c.name, c.sale])).toEqual([["Profitable", null], ["Unpriceable", null]]);
  });

  it("gives no profit for a stale house", async () => {
    const db = await fixture(2);
    const { crafts } = await getCrafts(db, HOUSE, [171], new Date(NOW.getTime() + 100 * HOUR));
    expect(crafts.every((c) => c.profit === null && c.reason?.kind === "stale")).toBe(true);
  });
});
