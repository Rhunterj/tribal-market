import { beforeEach, describe, expect, it } from "vitest";
import { applySchema, pendingRecipes, queueRecipes, recipeSyncDue, saveRecipes, unknownItemIds, upsertItems, type Db, type RecipeRef, type RecipeRow } from "../src/db/index.js";
import { pgliteDb } from "../src/testing.js";

const NOW = new Date("2026-12-22T10:00:00Z");
const ref = (recipeId: number): RecipeRef => ({ recipeId, professionId: 171, professionName: "Alchemy" });
const row = (id: number): RecipeRow => ({ id, professionId: 171, professionName: "Alchemy", name: `R${id}`, craftedItemId: 2454, craftedQuantity: 1, reagents: [{ itemId: 2449, quantity: 1 }, { itemId: 3371, quantity: 1 }] });

describe("recipe storage", () => {
  let db: Db;
  beforeEach(async () => {
    db = await pgliteDb();
    await applySchema(db);
  });

  it("applySchema is idempotent with the new tables", async () => {
    await applySchema(db);
    await applySchema(db);
  });

  it("a sync is due on an empty database, not while recipes are pending, and not within 7 days of completion", async () => {
    expect(await recipeSyncDue(db, NOW)).toBe(true);
    await queueRecipes(db, [ref(1), ref(2), ref(3)]);
    expect(await recipeSyncDue(db, NOW)).toBe(false);
    await saveRecipes(db, [row(1)], [2], NOW); // 3 still pending
    expect((await pendingRecipes(db, 10)).map((r) => r.recipeId)).toEqual([3]);
    expect(await recipeSyncDue(db, NOW)).toBe(false);
    await saveRecipes(db, [row(3)], [], NOW); // pass complete
    expect(await recipeSyncDue(db, new Date(NOW.getTime() + 6 * 86400_000))).toBe(false);
    expect(await recipeSyncDue(db, new Date(NOW.getTime() + 8 * 86400_000))).toBe(true);
  });

  it("saveRecipes with an empty queue and nothing removed does not move completed_at", async () => {
    await queueRecipes(db, [ref(1)]);
    await saveRecipes(db, [row(1)], [], NOW);
    const later = new Date(NOW.getTime() + 3 * 86400_000);
    await saveRecipes(db, [], [], later);
    expect((await db.query<{ completed_at: Date }>("SELECT completed_at FROM recipe_sync")).rows[0]!.completed_at.toISOString()).toBe(NOW.toISOString());
  });

  it("a pass completed exactly 7 days ago is due, 7 days minus one hour is not", async () => {
    await queueRecipes(db, [ref(1)]);
    await saveRecipes(db, [row(1)], [], NOW);
    expect(await recipeSyncDue(db, new Date(NOW.getTime() + 7 * 86400_000 - 3600_000))).toBe(false);
    expect(await recipeSyncDue(db, new Date(NOW.getTime() + 7 * 86400_000))).toBe(true);
  });

  it("saving a recipe again replaces its reagents", async () => {
    await saveRecipes(db, [row(1)], [], NOW);
    await saveRecipes(db, [{ ...row(1), reagents: [{ itemId: 765, quantity: 2 }] }], [], NOW);
    const { rows } = await db.query("SELECT item_id, quantity FROM recipe_reagent WHERE recipe_id = 1");
    expect(rows).toEqual([{ item_id: 765, quantity: 2 }]);
  });

  it("unknownItemIds includes recipe products and reagents, and vendor items lacking a vendor price", async () => {
    await saveRecipes(db, [row(1)], [], NOW);
    expect(await unknownItemIds(db, 50, NOW)).toEqual([2449, 2454, 3371]);
    await upsertItems(db, [{ id: 3371, name: "Empty Vial", quality: 1, icon: null }]); // named, no vendor price yet
    expect(await unknownItemIds(db, 50, NOW)).toEqual([2449, 2454, 3371]);
    await upsertItems(db, [{ id: 3371, name: "Empty Vial", quality: 1, icon: null, vendorPrice: 20 }]);
    expect(await unknownItemIds(db, 50, NOW)).toEqual([2449, 2454]);
    await upsertItems(db, [{ id: 3371, name: "Empty Vial", quality: 1, icon: null }]); // null does not erase
    expect((await db.query("SELECT vendor_price FROM item WHERE id = 3371")).rows[0]).toEqual({ vendor_price: 20 });
  });
});
