import { CONFIG } from "../config.js";
import { diffListings, type SaleListing } from "../sales.js";
import type { Db } from "./db.js";

const CHUNK = 10_000;

async function inChunks<T>(rows: T[], write: (chunk: T[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) await write(rows.slice(i, i + CHUNK));
}

const columns = (rows: SaleListing[]) => [
  rows.map((l) => l.id),
  rows.map((l) => l.itemId),
  rows.map((l) => l.unitPrice),
  rows.map((l) => l.quantity),
  rows.map((l) => l.band),
];

export type SyncResult = { recorded: boolean; sold: number; leftEarly: number; ranOut: number; added: number; removed: number };

/**
 * Brings listing_live of one house and kind up to a newer snapshot and, when the previous one is recent enough,
 * adds what happened in between to sale_daily. One transaction, so a crash never counts anything twice.
 */
export async function syncListings(
  db: Db,
  opts: { houseId: number; commodity: boolean; snapshotAt: Date; listings: SaleListing[] },
): Promise<SyncResult> {
  const { houseId, commodity, snapshotAt, listings } = opts;
  const at = snapshotAt.toISOString();

  return db.tx(async (tx) => {
    // FOR UPDATE: an overlapping run waits here and then sees the new mark.
    const mark = (
      await tx.query<{ snapshot_at: Date }>("SELECT snapshot_at FROM listing_mark WHERE house_id = $1 AND commodity = $2 FOR UPDATE", [houseId, commodity])
    ).rows[0]?.snapshot_at;
    const result: SyncResult = { recorded: false, sold: 0, leftEarly: 0, ranOut: 0, added: 0, removed: 0 };
    if (mark && snapshotAt <= mark) return result;

    // float8 so both drivers hand back numbers for the bigint columns (exact up to 2^53).
    const prev = await tx.query<SaleListing>(
      `SELECT id::float8 AS id, item_id AS "itemId", unit_price::float8 AS "unitPrice", quantity, band
         FROM listing_live WHERE house_id = $1 AND commodity = $2`,
      [houseId, commodity],
    );
    const { events, removed, added, changed } = diffListings(prev.rows, listings, { commodity });
    result.added = added.length;
    result.removed = removed.length;
    result.recorded = mark !== undefined && snapshotAt.getTime() - mark.getTime() <= CONFIG.salesMaxGapMinutes * 60_000;

    if (result.recorded) {
      for (const e of events) {
        result.sold += e.soldUnits;
        result.leftEarly += e.leftEarly;
        result.ranOut += e.ranOut;
      }
      await inChunks(events, (chunk) =>
        tx.query(
          `INSERT INTO sale_daily (item_id, house_id, day, sold_units, sold_value, left_early, ran_out)
           SELECT v.item_id, $1, $2::date, v.sold_units, v.sold_value, v.left_early, v.ran_out
             FROM unnest($3::int[], $4::int[], $5::bigint[], $6::int[], $7::int[])
               AS v(item_id, sold_units, sold_value, left_early, ran_out)
           ON CONFLICT (item_id, house_id, day) DO UPDATE
             SET sold_units = sale_daily.sold_units + EXCLUDED.sold_units,
                 sold_value = sale_daily.sold_value + EXCLUDED.sold_value,
                 left_early = sale_daily.left_early + EXCLUDED.left_early,
                 ran_out = sale_daily.ran_out + EXCLUDED.ran_out`,
          [
            houseId,
            at.slice(0, 10),
            chunk.map((e) => e.itemId),
            chunk.map((e) => e.soldUnits),
            chunk.map((e) => e.soldValue),
            chunk.map((e) => e.leftEarly),
            chunk.map((e) => e.ranOut),
          ],
        ),
      );
    }

    await inChunks(removed, (chunk) => tx.query("DELETE FROM listing_live WHERE house_id = $1 AND id = ANY($2::bigint[])", [houseId, chunk]));
    await inChunks(changed, (chunk) =>
      tx.query(
        `UPDATE listing_live l SET item_id = v.item_id, unit_price = v.unit_price, quantity = v.quantity, band = v.band
           FROM unnest($2::bigint[], $3::int[], $4::bigint[], $5::int[], $6::smallint[]) AS v(id, item_id, unit_price, quantity, band)
          WHERE l.house_id = $1 AND l.id = v.id`,
        [houseId, ...columns(chunk)],
      ),
    );
    await inChunks(added, (chunk) =>
      tx.query(
        `INSERT INTO listing_live (house_id, commodity, id, item_id, unit_price, quantity, band)
         SELECT $1, $2, v.* FROM unnest($3::bigint[], $4::int[], $5::bigint[], $6::int[], $7::smallint[]) AS v
         ON CONFLICT (house_id, id) DO UPDATE SET commodity = EXCLUDED.commodity, item_id = EXCLUDED.item_id,
           unit_price = EXCLUDED.unit_price, quantity = EXCLUDED.quantity, band = EXCLUDED.band`,
        [houseId, commodity, ...columns(chunk)],
      ),
    );
    await tx.query(
      `INSERT INTO listing_mark (house_id, commodity, snapshot_at) VALUES ($1, $2, $3::timestamptz)
       ON CONFLICT (house_id, commodity) DO UPDATE SET snapshot_at = EXCLUDED.snapshot_at`,
      [houseId, commodity, at],
    );
    return result;
  });
}

/** Drops sale counts older than CONFIG.salesRetentionDays. */
export async function pruneSales(db: Db, now: Date): Promise<{ deletedRows: number }> {
  const { rows } = await db.query<{ n: number }>(
    `WITH d AS (DELETE FROM sale_daily WHERE day < $1::date - $2::int RETURNING 1)
     SELECT count(*)::int AS n FROM d`,
    [now.toISOString().slice(0, 10), CONFIG.salesRetentionDays],
  );
  return { deletedRows: rows[0]?.n ?? 0 };
}
