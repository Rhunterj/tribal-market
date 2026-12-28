import { atMovedPrice, moveHeld } from "../mover.js";
import type { Db } from "./db.js";
import type { ItemSummary } from "./read.js";

const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;
const LOOKBACK_DAYS = 14;

/**
 * What is known about one mover. `sales` counts confirmed purchases from the UTC day the move started (a lower bound:
 * only partial buys from a stack are seen); `atMovedPrice` says whether buyers paid the moved price rather than the old
 * one. `sales` is null when that cannot be told: the item is not sold in stacks, or the lookup failed.
 */
export type MoverNote = {
  since: Date;
  heldHours: number;
  sales: { units: number; avgPrice: number | null; atMovedPrice: boolean } | null;
};

const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Per mover: how long its price has held and what sold since. Items whose hourly history does not show the move are absent. */
export async function getMoverNotes(db: Db, houseId: number, items: ItemSummary[]): Promise<Map<number, MoverNote>> {
  const movers = items.filter((i) => i.latestMarket !== null && i.median14 !== null && i.latestAt !== null);
  const notes = new Map<number, MoverNote>();
  if (movers.length === 0) return notes;
  const ids = movers.map((i) => i.id);
  const newest = Math.max(...movers.map((i) => i.latestAt!.getTime()));

  const { rows } = await db.query<{ item_id: number; day: string; market: (number | null)[] }>(
    `SELECT item_id, day::text AS day, market FROM price_hourly
      WHERE house_id = $1 AND item_id = ANY($2::int[]) AND day >= $3::date ORDER BY item_id, day`,
    [houseId, ids, dayOf(newest - LOOKBACK_DAYS * DAY_MS)],
  );
  const points = new Map<number, { t: number; market: number | null }[]>();
  for (const row of rows) {
    const list = points.get(row.item_id) ?? [];
    const start = Date.parse(`${row.day}T00:00:00Z`);
    for (let h = 0; h < 24; h++) list.push({ t: start + h * HOUR_MS, market: row.market[h] ?? null });
    points.set(row.item_id, list);
  }
  for (const item of movers) {
    const upTo = (points.get(item.id) ?? []).filter((p) => p.t <= item.latestAt!.getTime());
    const held = moveHeld(upTo, item.median14!, item.latestMarket!);
    if (held) notes.set(item.id, { since: new Date(held.since), heldHours: held.hours, sales: null });
  }
  if (notes.size === 0) return notes;

  try {
    const noted = [...notes.keys()];
    const firstDay = dayOf(Math.min(...[...notes.values()].map((n) => n.since.getTime())));
    const [stackable, sold] = await Promise.all([
      db.query<{ item_id: number }>("SELECT DISTINCT item_id FROM listing_live WHERE house_id = $1 AND commodity AND item_id = ANY($2::int[])", [houseId, noted]),
      // float8 so both drivers hand back numbers (a bigint sum arrives as a string in node-postgres).
      db.query<{ item_id: number; day: string; units: number; value: number }>(
        `SELECT item_id, day::text AS day, sold_units::float8 AS units, sold_value::float8 AS value FROM sale_daily
          WHERE house_id = $1 AND item_id = ANY($2::int[]) AND day >= $3::date`,
        [houseId, noted, firstDay],
      ),
    ]);
    const byId = new Map(movers.map((i) => [i.id, i]));
    for (const { item_id } of stackable.rows) {
      const note = notes.get(item_id)!;
      const sinceDay = dayOf(note.since.getTime());
      let units = 0;
      let value = 0;
      for (const r of sold.rows) {
        if (r.item_id !== item_id || r.day < sinceDay) continue;
        units += r.units;
        value += r.value;
      }
      const avgPrice = units > 0 ? Math.floor(value / units) : null;
      const item = byId.get(item_id)!;
      note.sales = { units, avgPrice, atMovedPrice: avgPrice !== null && atMovedPrice(avgPrice, item.median14!, item.latestMarket!) };
    }
  } catch (err) {
    // The sales tables arrive with the collector; without them, or on any failure, the list still shows how long a move held.
    if ((err as { code?: unknown }).code !== "42P01") console.error("mover sales failed (ignored):", err);
  }
  return notes;
}
