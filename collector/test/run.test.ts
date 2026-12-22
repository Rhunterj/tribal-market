import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applySchema, type Db } from "@tribal-market/core/db";
import { pgliteDb } from "@tribal-market/core/testing";
import type { Api } from "../src/blizzard.js";
import { collectOnce } from "../src/collect.js";

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../packages/core/test/fixtures/${name}`, import.meta.url), "utf8"));

const HOUSE = 113;
const LAST_MODIFIED = new Date("2026-12-22T10:07:03Z");
const NOW = new Date("2026-12-22T10:20:00Z");

type Bodies = { items: unknown; commodities: unknown };

function fakeApi(opts: { bodies?: Bodies; lastModified?: Date; failKind?: "items" | "commodities"; item?: Api["fetchItem"] } = {}) {
  const bodies = opts.bodies ?? { items: fixture("house-items.json"), commodities: fixture("house-commodities.json") };
  const lastModified = opts.lastModified ?? LAST_MODIFIED;
  const api: Api = {
    async fetchSnapshot(_houseId, kind, ifModifiedSince) {
      if (kind === opts.failKind) throw new Error(`boom ${kind}`);
      if (ifModifiedSince && ifModifiedSince >= lastModified) return { status: "unchanged" };
      return { status: "ok", lastModified, body: bodies[kind] };
    },
    fetchItem: opts.item ?? (async (id) => ({ id, name: `Item ${id}`, quality: 2, icon: null })),
  };
  return api;
}

const count = async (db: Db, table: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]!.n;

let db: Db;
beforeEach(async () => {
  db = await pgliteDb();
  await applySchema(db);
});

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
      return { id, name: `Item ${id}`, quality: 1, icon: null };
    };
    await collectOnce(db, fakeApi({ item }), { houseId: HOUSE, now: NOW });
    expect(peak).toBe(10);
  });

  it("records a null name as a miss and does not request it again", async () => {
    const requested: number[] = [];
    const item: Api["fetchItem"] = async (id) => {
      requested.push(id);
      return id === requested[0] ? null : { id, name: `Item ${id}`, quality: 1, icon: null };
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
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const item: Api["fetchItem"] = async () => {
      throw new Error("names down");
    };
    const result = await collectOnce(db, fakeApi({ item }), { houseId: HOUSE, now: NOW });
    expect(result).toMatchObject({ items: "written", namesFetched: 0 });
    expect(spy).toHaveBeenCalledWith(expect.stringMatching(/0 named, 0 not found, \d+ failed/));
    expect(await count(db, "item_name_miss")).toBe(0);
    spy.mockRestore();
  });
});
