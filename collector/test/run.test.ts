import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applySchema, upsertItems, type Db } from "@tribal-market/core/db";
import { pgliteDb } from "@tribal-market/core/testing";
import type { RecipeRef } from "@tribal-market/core/db";
import type { Api } from "../src/blizzard.js";
import { collectOnce } from "../src/collect.js";

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../packages/core/test/fixtures/${name}`, import.meta.url), "utf8"));

const HOUSE = 113;
const LAST_MODIFIED = new Date("2026-12-22T10:07:03Z");
const NOW = new Date("2026-12-22T10:20:00Z");

type Bodies = { items: unknown; commodities: unknown };

const recipeRefs = (...ids: number[]): RecipeRef[] => ids.map((recipeId) => ({ recipeId, professionId: 171, professionName: "Alchemy" }));
const recipeFor = (id: number) => ({ id, name: `Recipe ${id}`, craftedItemId: 90000 + id, craftedQuantity: 1, reagents: [{ itemId: 91000 + id, quantity: 2 }] });

function fakeApi(
  opts: {
    bodies?: Bodies;
    lastModified?: Date;
    failKind?: "items" | "commodities";
    item?: Api["fetchItem"];
    recipeIndex?: Api["fetchRecipeIndex"];
    recipe?: Api["fetchRecipe"];
  } = {},
) {
  const bodies = opts.bodies ?? { items: fixture("house-items.json"), commodities: fixture("house-commodities.json") };
  const lastModified = opts.lastModified ?? LAST_MODIFIED;
  const api: Api = {
    async fetchSnapshot(_houseId, kind, ifModifiedSince) {
      if (kind === opts.failKind) throw new Error(`boom ${kind}`);
      if (ifModifiedSince && ifModifiedSince >= lastModified) return { status: "unchanged" };
      return { status: "ok", lastModified, body: bodies[kind] };
    },
    fetchItem: opts.item ?? (async (id) => ({ id, name: `Item ${id}`, quality: 2, icon: null, vendorPrice: null, equippable: false })),
    fetchRecipeIndex: opts.recipeIndex ?? (async () => recipeRefs(1, 2)),
    fetchRecipe: opts.recipe ?? (async (id) => recipeFor(id)),
  };
  return api;
}

const count = async (db: Db, table: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]!.n;

let db: Db;
beforeEach(async () => {
  db = await pgliteDb();
  await applySchema(db);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("collectOnce", () => {
  it("writes both kinds, truncating to the UTC hour, and fetches names", async () => {
    const result = await collectOnce(db, fakeApi(), { houseId: HOUSE, now: NOW });
    expect(result.items).toBe("written");
    expect(result.commodities).toBe("written");
    expect(result.newSlots).toBeGreaterThan(0);
    expect(result.namesFetched).toBeGreaterThan(0);
    expect(result.namesFetched).toBeLessThanOrEqual(500);
    expect(await count(db, "item")).toBe(result.namesFetched);
    const { rows } = await db.query<{ hour: Date }>("SELECT hour FROM hour_log WHERE house_id = $1", [HOUSE]);
    expect(rows.map((r) => r.hour.toISOString())).toEqual(["2026-12-22T10:00:00.000Z"]);
  });

  it("changes nothing when the same snapshot is seen again", async () => {
    await collectOnce(db, fakeApi(), { houseId: HOUSE, now: NOW });
    const before = [await count(db, "price_hourly"), await count(db, "price_daily"), await count(db, "item")];
    const second = await collectOnce(db, fakeApi(), { houseId: HOUSE, now: NOW });
    expect(second).toMatchObject({ items: "unchanged", commodities: "unchanged", newSlots: 0 });
    expect([await count(db, "price_hourly"), await count(db, "price_daily"), await count(db, "item")]).toEqual(before);
  });

  it("keeps fetching missing names on a run that finds no new snapshot", async () => {
    const noNames: Api = { ...fakeApi(), fetchItem: async () => { throw new Error("names down"); } };
    await collectOnce(db, noNames, { houseId: HOUSE, now: NOW });
    expect(await count(db, "item")).toBe(0);
    const second = await collectOnce(db, fakeApi(), { houseId: HOUSE, now: NOW });
    expect(second).toMatchObject({ items: "unchanged", commodities: "unchanged", newSlots: 0 });
    expect(second.namesFetched).toBeGreaterThan(0);
    expect(await count(db, "item")).toBe(second.namesFetched);
  });

  it("skips a snapshot whose Last-Modified is not newer than the mark, even if the API sends it", async () => {
    await collectOnce(db, fakeApi(), { houseId: HOUSE, now: NOW });
    const stale: Api = { ...fakeApi(), fetchSnapshot: async () => ({ status: "ok", lastModified: LAST_MODIFIED, body: fixture("house-items.json") }) };
    const result = await collectOnce(db, stale, { houseId: HOUSE, now: NOW });
    expect(result).toMatchObject({ items: "unchanged", commodities: "unchanged", newSlots: 0 });
  });

  it("writes items, then rejects, when commodities fail", async () => {
    await expect(collectOnce(db, fakeApi({ failKind: "commodities" }), { houseId: HOUSE, now: NOW })).rejects.toThrow("boom commodities");
    expect(await count(db, "price_hourly")).toBeGreaterThan(0);
    const marks = await db.query<{ kind: string }>("SELECT kind FROM snapshot_mark");
    expect(marks.rows.map((r) => r.kind)).toEqual(["items"]);
    expect(await count(db, "item_state")).toBeGreaterThan(0);
  });

  it("writes nothing and rejects when the body is malformed", async () => {
    const api = fakeApi({ bodies: { items: { auctions: "nope" }, commodities: fixture("house-commodities.json") } });
    await expect(collectOnce(db, api, { houseId: HOUSE, now: NOW })).rejects.toThrow();
    const marks = await db.query<{ kind: string }>("SELECT kind FROM snapshot_mark");
    expect(marks.rows.map((r) => r.kind)).toEqual(["commodities"]);
  });

  it("rejects without writing state when both kinds fail", async () => {
    const api: Api = { ...fakeApi(), fetchSnapshot: async () => { throw new Error("down"); } };
    await expect(collectOnce(db, api, { houseId: HOUSE, now: NOW })).rejects.toThrow("down");
    expect(await count(db, "snapshot_mark")).toBe(0);
  });

  it("treats an empty snapshot as a failed fetch: nothing written, the run rejects", async () => {
    const bodies = { items: fixture("house-empty.json"), commodities: fixture("house-empty-commodities.json") };
    await expect(collectOnce(db, fakeApi({ bodies }), { houseId: HOUSE, now: NOW })).rejects.toThrow(/items snapshot has no listings/);
    expect(await count(db, "snapshot_mark")).toBe(0);
    expect(await count(db, "hour_log")).toBe(0);
  });

  it("writes the other kind when one kind's snapshot is empty, then rejects", async () => {
    const bodies = { items: fixture("house-items.json"), commodities: fixture("house-empty-commodities.json") };
    await expect(collectOnce(db, fakeApi({ bodies }), { houseId: HOUSE, now: NOW })).rejects.toThrow(/commodities snapshot has no listings/);
    const marks = await db.query<{ kind: string }>("SELECT kind FROM snapshot_mark");
    expect(marks.rows.map((r) => r.kind)).toEqual(["items"]);
  });

  it("still resolves when item names cannot be fetched", async () => {
    const result = await collectOnce(db, fakeApi({ item: async () => null }), { houseId: HOUSE, now: NOW });
    expect(result.namesFetched).toBe(0);
    expect(await count(db, "item")).toBe(0);
  });

  it("fetches names at most 10 at a time", async () => {
    let active = 0;
    let peak = 0;
    const item: Api["fetchItem"] = async (id) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return { id, name: `Item ${id}`, quality: 1, icon: null, vendorPrice: null, equippable: false };
    };
    await collectOnce(db, fakeApi({ item }), { houseId: HOUSE, now: NOW });
    expect(peak).toBe(10);
  });

  it("records a null name as a miss and does not request it again", async () => {
    const requested: number[] = [];
    const item: Api["fetchItem"] = async (id) => {
      requested.push(id);
      return id === requested[0] ? null : { id, name: `Item ${id}`, quality: 1, icon: null, vendorPrice: null, equippable: false };
    };
    await collectOnce(db, fakeApi({ item }), { houseId: HOUSE, now: NOW });
    const missed = requested[0]!;
    const { rows } = await db.query<{ id: number }>("SELECT id FROM item_name_miss");
    expect(rows.map((r) => r.id)).toEqual([missed]);

    requested.length = 0;
    await collectOnce(db, fakeApi({ item, lastModified: new Date("2026-12-22T11:07:03Z") }), { houseId: HOUSE, now: new Date("2026-12-22T11:20:00Z") });
    expect(requested).not.toContain(missed);
  });

  it("keeps the Blizzard error, with the later failure as its cause", async () => {
    // prune fails after the commodities failure
    const flaky: Db = { ...db, query: async (sql, params) => (sql.includes("DELETE FROM price_hourly") ? Promise.reject(new Error("prune down")) : db.query(sql, params)) };
    const error = await collectOnce(flaky, fakeApi({ failKind: "commodities" }), { houseId: HOUSE, now: NOW }).catch((e: Error) => e);
    expect((error as Error).message).toBe("boom commodities");
    expect(((error as Error).cause as Error).message).toBe("prune down");
  });

  it("counts failed name lookups without recording misses or failing the run", async () => {
    const spy = vi.mocked(console.log);
    const item: Api["fetchItem"] = async () => {
      throw new Error("names down");
    };
    const result = await collectOnce(db, fakeApi({ item }), { houseId: HOUSE, now: NOW });
    expect(result).toMatchObject({ items: "written", namesFetched: 0 });
    expect(spy).toHaveBeenCalledWith(expect.stringMatching(/0 named, 0 not found, \d+ failed/));
    expect(await count(db, "item_name_miss")).toBe(0);
  });
});

describe("recipe stage", () => {
  it("saves the recipes on a first run and names their ingredients in the same run", async () => {
    const result = await collectOnce(db, fakeApi(), { houseId: HOUSE, now: NOW });
    expect(result.recipesSaved).toBe(2);
    expect(await count(db, "recipe")).toBe(2);
    expect(await count(db, "recipe_reagent")).toBe(2);
    const { rows } = await db.query<{ id: number }>("SELECT id FROM item WHERE id IN (90001, 91001, 91002)");
    expect(rows.map((r) => r.id).sort()).toEqual([90001, 91001, 91002]);
  });

  it("leaves a thrown recipe pending, succeeds, and resumes without re-reading the index", async () => {
    const recipeIndex = vi.fn(async () => recipeRefs(1, 2, 3));
    const flaky = fakeApi({
      recipeIndex,
      recipe: async (id) => {
        if (id === 2) throw new Error("recipe down");
        return recipeFor(id);
      },
    });
    const first = await collectOnce(db, flaky, { houseId: HOUSE, now: NOW });
    expect(first.recipesSaved).toBe(2);
    expect(await count(db, "recipe")).toBe(2);
    expect((await db.query<{ recipe_id: number }>("SELECT recipe_id FROM recipe_pending")).rows.map((r) => r.recipe_id)).toEqual([2]);

    const second = await collectOnce(db, fakeApi({ recipeIndex }), { houseId: HOUSE, now: NOW });
    expect(second.recipesSaved).toBe(1);
    expect(await count(db, "recipe")).toBe(3);
    expect(await count(db, "recipe_pending")).toBe(0);
    expect(recipeIndex).toHaveBeenCalledTimes(1);
  });

  it("clears recipes that return null without saving them", async () => {
    const result = await collectOnce(db, fakeApi({ recipe: async (id) => (id === 1 ? null : recipeFor(id)) }), { houseId: HOUSE, now: NOW });
    expect(result.recipesSaved).toBe(1);
    expect(await count(db, "recipe_pending")).toBe(0);
  });

  it("does not fail the run when the recipe index cannot be fetched", async () => {
    const recipeIndex = async (): Promise<RecipeRef[]> => {
      throw new Error("index down");
    };
    const result = await collectOnce(db, fakeApi({ recipeIndex }), { houseId: HOUSE, now: NOW });
    expect(result).toMatchObject({ items: "written", commodities: "written", recipesSaved: 0 });
    expect(await count(db, "price_hourly")).toBeGreaterThan(0);
    expect(vi.mocked(console.error)).toHaveBeenCalledWith(expect.stringContaining("Recipe stage failed (ignored)"));
  });

  it("does nothing on a later run the same day once complete", async () => {
    await collectOnce(db, fakeApi(), { houseId: HOUSE, now: NOW });
    const recipeIndex = vi.fn(async () => recipeRefs(1, 2));
    const recipe = vi.fn(async (id: number) => recipeFor(id));
    const result = await collectOnce(db, fakeApi({ recipeIndex, recipe }), { houseId: HOUSE, now: new Date("2026-12-22T11:20:00Z") });
    expect(result.recipesSaved).toBe(0);
    expect(recipeIndex).not.toHaveBeenCalled();
    expect(recipe).not.toHaveBeenCalled();
  });

  it("fetches the index again exactly when 7 days have passed since the completed pass", async () => {
    const recipeIndex = vi.fn(async () => recipeRefs(1, 2));
    const api = fakeApi({ recipeIndex });
    await collectOnce(db, api, { houseId: HOUSE, now: NOW });
    expect(recipeIndex).toHaveBeenCalledTimes(1);
    for (let h = 1; h <= 8 * 24; h++) {
      await collectOnce(db, api, { houseId: HOUSE, now: new Date(NOW.getTime() + h * 3600_000) });
      expect(recipeIndex).toHaveBeenCalledTimes(h >= 7 * 24 ? 2 : 1);
    }
  }, 120_000);

  it("treats an empty recipe index as a failure and marks nothing complete", async () => {
    const result = await collectOnce(db, fakeApi({ recipeIndex: async () => [] }), { houseId: HOUSE, now: NOW });
    expect(result.recipesSaved).toBe(0);
    expect(await count(db, "recipe_sync")).toBe(0);
    expect(vi.mocked(console.error)).toHaveBeenCalledWith(expect.stringContaining("Recipe stage failed (ignored)"));
  });

  it("stores the vendorPrice that fetchItem returns", async () => {
    const item: Api["fetchItem"] = async (id) => ({ id, name: `Item ${id}`, quality: 2, icon: null, vendorPrice: 77, equippable: false });
    await collectOnce(db, fakeApi({ item }), { houseId: HOUSE, now: NOW });
    const { rows } = await db.query<{ vendor_price: number }>("SELECT vendor_price FROM item WHERE vendor_price IS NOT NULL LIMIT 1");
    expect(rows[0]!.vendor_price).toBe(77);
  });

  const product = { id: 90001, name: "Product", quality: 1, icon: null };

  it("fills equippable for a named product that does not have it yet", async () => {
    await upsertItems(db, [product]);
    const item: Api["fetchItem"] = async (id) => ({ id, name: `Item ${id}`, quality: 1, icon: null, vendorPrice: null, equippable: true });
    await collectOnce(db, fakeApi({ item }), { houseId: HOUSE, now: NOW });
    expect((await db.query("SELECT equippable FROM item WHERE id = 90001")).rows[0]).toEqual({ equippable: true });
  });

  it("records a miss for a named product whose fetch returns null, and does not request it again", async () => {
    await upsertItems(db, [product]);
    const requested: number[] = [];
    const item: Api["fetchItem"] = async (id) => {
      requested.push(id);
      return id === 90001 ? null : { id, name: `Item ${id}`, quality: 1, icon: null, vendorPrice: null, equippable: false };
    };
    await collectOnce(db, fakeApi({ item }), { houseId: HOUSE, now: NOW });
    expect(requested).toContain(90001);
    expect((await db.query("SELECT id FROM item_name_miss")).rows).toEqual([{ id: 90001 }]);
    requested.length = 0;
    await collectOnce(db, fakeApi({ item }), { houseId: HOUSE, now: new Date("2026-12-22T11:20:00Z") });
    expect(requested).not.toContain(90001);
  });

  it("fetches at most 500 recipes per run, 10 at a time", async () => {
    let active = 0;
    let peak = 0;
    const recipe: Api["fetchRecipe"] = async (id) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 1));
      active--;
      return recipeFor(id);
    };
    const recipeIndex = async () => recipeRefs(...Array.from({ length: 520 }, (_, i) => i + 1));
    const result = await collectOnce(db, fakeApi({ recipe, recipeIndex }), { houseId: HOUSE, now: NOW });
    expect(result.recipesSaved).toBe(500);
    expect(await count(db, "recipe_pending")).toBe(20);
    expect(peak).toBe(10);
  });
});

describe("sales stage", () => {
  const LATER = new Date("2026-12-22T11:07:03Z");
  const LATER_NOW = new Date("2026-12-22T11:20:00Z");
  const auction = (id: number, quantity: number, over: Record<string, unknown> = {}) => ({ id, item: { id: 100 + id }, quantity, time_left: "LONG", unit_price: 40, ...over });
  const bodies = (quantity: number): Bodies => ({ items: { auctions: [auction(1, 1)] }, commodities: { auctions: [auction(2, quantity)] } });
  const marks = async () => (await db.query<{ commodity: boolean }>("SELECT commodity FROM listing_mark ORDER BY commodity")).rows.map((r) => r.commodity);
  /** A database whose sales transactions fail. */
  const salesDown = (): Db => ({
    ...db,
    tx: (fn) =>
      db.tx((tx) => fn({ ...tx, query: (sql, params) => (sql.includes("listing_mark") ? Promise.reject(new Error("sales down")) : tx.query(sql, params)) })),
  });

  it("takes a baseline of both kinds, then records what changed", async () => {
    await collectOnce(db, fakeApi({ bodies: bodies(10) }), { houseId: HOUSE, now: NOW });
    expect(await marks()).toEqual([false, true]);
    expect(await count(db, "listing_live")).toBe(2);
    expect(vi.mocked(console.log)).toHaveBeenCalledWith("sales commodities: baseline of 1 listings");

    await collectOnce(db, fakeApi({ bodies: bodies(6), lastModified: LATER }), { houseId: HOUSE, now: LATER_NOW });
    expect(vi.mocked(console.log)).toHaveBeenCalledWith("sales commodities: 4 sold, 0 left early, 0 ran out (+0 -0 listings)");
    expect((await db.query("SELECT item_id, sold_units FROM sale_daily")).rows).toEqual([{ item_id: 102, sold_units: 4 }]);
  });

  it("does not sync an unchanged snapshot", async () => {
    await collectOnce(db, fakeApi(), { houseId: HOUSE, now: NOW });
    vi.mocked(console.log).mockClear();
    await collectOnce(db, fakeApi(), { houseId: HOUSE, now: NOW });
    expect(vi.mocked(console.log)).not.toHaveBeenCalledWith(expect.stringMatching(/^sales /));
  });

  it("does not fail the run or stop the recipe and name stages when it throws", async () => {
    const result = await collectOnce(salesDown(), fakeApi(), { houseId: HOUSE, now: NOW });
    expect(result).toMatchObject({ items: "written", commodities: "written", recipesSaved: 2 });
    expect(result.namesFetched).toBeGreaterThan(0);
    expect(vi.mocked(console.error)).toHaveBeenCalledWith(expect.stringMatching(/^Sales stage failed \(ignored\): .*sales down/));
    expect(await count(db, "listing_live")).toBe(0);
  });

  it("skips a kind whose listings have lost their time_left, rather than counting all as gone", async () => {
    await collectOnce(db, fakeApi({ bodies: bodies(10) }), { houseId: HOUSE, now: NOW });
    const changed: Bodies = { items: { auctions: [auction(1, 1)] }, commodities: { auctions: [auction(2, 10, { time_left: "NEW_BAND" })] } };
    await collectOnce(db, fakeApi({ bodies: changed, lastModified: LATER }), { houseId: HOUSE, now: LATER_NOW });
    expect(await count(db, "sale_daily")).toBe(0);
    expect(await count(db, "listing_live")).toBe(2);
    expect(vi.mocked(console.error)).toHaveBeenCalledWith(expect.stringContaining("Sales stage failed (ignored)"));
  });

  it.each([
    ["gap", new Date("2026-12-22T13:07:03Z"), 10],
    ["shrunk", LATER, 1],
  ])("logs why nothing was recorded (%s)", async (reason, lastModified, kept) => {
    const many = (n: number): Bodies => ({ items: { auctions: [auction(1, 1)] }, commodities: { auctions: Array.from({ length: n }, (_, i) => auction(i + 2, 5)) } });
    await collectOnce(db, fakeApi({ bodies: many(10) }), { houseId: HOUSE, now: NOW });
    await collectOnce(db, fakeApi({ bodies: many(kept), lastModified }), { houseId: HOUSE, now: LATER_NOW });
    expect(vi.mocked(console.log)).toHaveBeenCalledWith(`sales commodities: not recorded (${reason}), ${kept} listings`);
    expect(await count(db, "sale_daily")).toBe(0);
  });

  const unreadable: [string, Record<string, unknown>, RegExp][] = [
    ["parses to nothing", { time_left: "NEW_BAND" }, /commodities: only 0 of 1 priced listings are usable/],
    [
      "cannot be parsed",
      Object.defineProperty({}, "time_left", { enumerable: true, get: () => { throw new Error("parse down"); } }),
      /parse down/,
    ],
  ];

  it.each(unreadable)("carries on when a kind's listings %s", async (_name, over, message) => {
    // defineProperty, not a spread: spreading would call the getter here.
    const bad = Object.defineProperties(auction(2, 10), Object.getOwnPropertyDescriptors(over));
    const result = await collectOnce(db, fakeApi({ bodies: { items: { auctions: [auction(1, 1)] }, commodities: { auctions: [bad] } } }), {
      houseId: HOUSE,
      now: NOW,
    });
    expect(result).toMatchObject({ items: "written", commodities: "written", recipesSaved: 2 });
    expect(result.namesFetched).toBeGreaterThan(0);
    expect(await marks()).toEqual([false]);
    expect(vi.mocked(console.error)).toHaveBeenCalledWith(expect.stringMatching(message));
  });
});
