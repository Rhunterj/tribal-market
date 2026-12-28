import { CONFIG } from "../config.js";
import type { SaleStats } from "../sale-signal.js";
import type { Db } from "./db.js";

/**
 * Sale counts per item over the last CONFIG.salesWindowDays UTC days; items without any are absent.
 * Empty while the collector has not created sale_daily (the site can deploy first).
 */
export async function getSaleStats(db: Db, houseId: number, itemIds: number[], now: Date): Promise<Map<number, SaleStats>> {
  if (itemIds.length === 0) return new Map();
  try {
    // float8 so both drivers hand back numbers (a bigint or numeric sum arrives as a string in node-postgres).
    const { rows } = await db.query<SaleStats & { item_id: number }>(
      `SELECT item_id, SUM(sold_units)::float8 AS "soldUnits", SUM(sold_value)::float8 AS "soldValue",
              SUM(left_early)::float8 AS "leftEarly", SUM(ran_out)::float8 AS "ranOut",
              (COUNT(*) FILTER (WHERE ran_out > 0))::int AS "ranOutDays"
         FROM sale_daily
        WHERE house_id = $1 AND item_id = ANY($2::int[]) AND day > $3::date - $4::int
        GROUP BY item_id`,
      [houseId, itemIds, now.toISOString().slice(0, 10), CONFIG.salesWindowDays],
    );
    return new Map(rows.map(({ item_id, ...stats }) => [item_id, stats]));
  } catch (err) {
    if ((err as { code?: unknown }).code === "42P01") return new Map(); // undefined table
    throw err;
  }
}
