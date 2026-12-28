import { CONFIG } from "../config.js";
import type { SaleListing } from "../sales.js";
import type { Db } from "./db.js";

const CHUNK = 10_000;
/** Below this share of the current live count, a new snapshot is taken as broken and no events are recorded. */
const MIN_KEPT_SHARE = 0.5;

export type SyncReason = "recorded" | "baseline" | "gap" | "stale" | "shrunk";
export type SyncResult = { recorded: boolean; reason: SyncReason; sold: number; leftEarly: number; ranOut: number; added: number; removed: number };

/** A transaction bounded on the server (SET LOCAL ends with it) and by the caller's deadline, checked before every statement. */
function boundedTx<T>(db: Db, deadline: Date | undefined, fn: (query: Db["query"]) => Promise<T>): Promise<T> {
  return db.tx(async (tx) => {
    const query: Db["query"] = async (sql, params) => {
      if (deadline && Date.now() > deadline.getTime()) throw new Error("sales sync ran out of time");
      return tx.query(sql, params);
    };
    await query("SET LOCAL lock_timeout = '5s'");
    await query("SET LOCAL statement_timeout = '30s'");
    return fn(query);
  });
}

/** Loads the snapshot into a temp table that lasts until the end of the transaction. */
async function loadNext(query: Db["query"], listings: SaleListing[]): Promise<void> {
  // A second sync inside one transaction finds the table of the first.
  await query("DROP TABLE IF EXISTS pg_temp.sale_next");
  await query(
    `CREATE TEMP TABLE sale_next (
       id bigint PRIMARY KEY, item_id int NOT NULL, unit_price bigint NOT NULL, quantity int NOT NULL, band smallint NOT NULL
     ) ON COMMIT DROP`,
  );
  for (let i = 0; i < listings.length; i += CHUNK) {
    const chunk = listings.slice(i, i + CHUNK);
    await query(
      `INSERT INTO pg_temp.sale_next (id, item_id, unit_price, quantity, band)
       SELECT * FROM unnest($1::bigint[], $2::int[], $3::bigint[], $4::int[], $5::smallint[])`,
      [chunk.map((l) => l.id), chunk.map((l) => l.itemId), chunk.map((l) => l.unitPrice), chunk.map((l) => l.quantity), chunk.map((l) => l.band)],
    );
  }
  // Temp tables are never analyzed on their own, and the joins below need the row count.
  await query("ANALYZE pg_temp.sale_next");
}

/**
 * Brings listing_live of one house and kind up to a newer snapshot and, when the previous one is recent enough,
 * adds what happened in between to sale_daily. One transaction, so a crash never counts anything twice.
 * The comparison runs in the database, so that no listing is ever read back: diffListings is its reference.
 */
export async function syncListings(
  db: Db,
  opts: { houseId: number; commodity: boolean; snapshotAt: Date; listings: SaleListing[]; deadline?: Date },
): Promise<SyncResult> {
  const { houseId, commodity, snapshotAt, listings, deadline } = opts;
  const at = snapshotAt.toISOString();
  const kind = [houseId, commodity];

  return boundedTx(db, deadline, async (query) => {
    // FOR UPDATE: an overlapping run waits here and then sees the new mark.
    const mark = (
      await query<{ snapshot_at: Date }>("SELECT snapshot_at FROM listing_mark WHERE house_id = $1 AND commodity = $2 FOR UPDATE", kind)
    ).rows[0]?.snapshot_at;
    const result: SyncResult = { recorded: false, reason: "stale", sold: 0, leftEarly: 0, ranOut: 0, added: 0, removed: 0 };
    if (mark && snapshotAt <= mark) return result;

    if (!mark) result.reason = "baseline";
    else if (snapshotAt.getTime() - mark.getTime() > CONFIG.salesMaxGapMinutes * 60_000) result.reason = "gap";
    else {
      const current = (await query<{ n: number }>("SELECT count(*)::int AS n FROM listing_live WHERE house_id = $1 AND commodity = $2", kind)).rows[0]!.n;
      result.reason = listings.length < current * MIN_KEPT_SHARE ? "shrunk" : "recorded";
    }
    result.recorded = result.reason === "recorded";

    await loadNext(query, listings);

    if (result.recorded) {
      // Before the live set changes. A surviving listing sells what it lost, at its previous unit price.
      const { rows } = await query<{ sold: number; leftEarly: number; ranOut: number }>(
        `WITH events AS (
           SELECT l.item_id,
                  sum(CASE WHEN n.id IS NULL THEN 0 ELSE l.quantity - n.quantity END) AS sold_units,
                  sum(CASE WHEN n.id IS NULL THEN 0 ELSE (l.quantity - n.quantity)::bigint * l.unit_price END) AS sold_value,
                  sum(CASE WHEN n.id IS NULL AND l.band >= 2 THEN l.quantity ELSE 0 END) AS left_early,
                  sum(CASE WHEN n.id IS NULL AND l.band < 2 THEN l.quantity ELSE 0 END) AS ran_out
             FROM listing_live l LEFT JOIN pg_temp.sale_next n ON n.id = l.id
            WHERE l.house_id = $1 AND l.commodity = $2 AND (n.id IS NULL OR ($2 AND n.quantity < l.quantity))
            GROUP BY l.item_id
         ), written AS (
           INSERT INTO sale_daily (item_id, house_id, day, sold_units, sold_value, left_early, ran_out)
           SELECT item_id, $1, $3::date, sold_units, sold_value, left_early, ran_out FROM events
           ON CONFLICT (item_id, house_id, day) DO UPDATE
             SET sold_units = sale_daily.sold_units + EXCLUDED.sold_units,
                 sold_value = sale_daily.sold_value + EXCLUDED.sold_value,
                 left_early = sale_daily.left_early + EXCLUDED.left_early,
                 ran_out = sale_daily.ran_out + EXCLUDED.ran_out
         )
         SELECT coalesce(sum(sold_units), 0)::float8 AS sold, coalesce(sum(left_early), 0)::float8 AS "leftEarly",
                coalesce(sum(ran_out), 0)::float8 AS "ranOut"
           FROM events`,
        [...kind, at.slice(0, 10)],
      );
      Object.assign(result, rows[0]);
    }

    result.removed = (
      await query<{ n: number }>(
        `WITH d AS (
           DELETE FROM listing_live l WHERE l.house_id = $1 AND l.commodity = $2
              AND NOT EXISTS (SELECT 1 FROM pg_temp.sale_next n WHERE n.id = l.id)
           RETURNING 1
         )
         SELECT count(*)::int AS n FROM d`,
        kind,
      )
    ).rows[0]!.n;
    await query(
      `UPDATE listing_live l SET item_id = n.item_id, unit_price = n.unit_price, quantity = n.quantity, band = n.band
         FROM pg_temp.sale_next n
        WHERE l.house_id = $1 AND l.commodity = $2 AND l.id = n.id AND (l.quantity <> n.quantity OR l.band <> n.band)`,
      kind,
    );
    result.added = (
      await query<{ n: number }>(
        `WITH a AS (
           INSERT INTO listing_live (house_id, commodity, id, item_id, unit_price, quantity, band)
           SELECT $1, $2, n.id, n.item_id, n.unit_price, n.quantity, n.band FROM pg_temp.sale_next n
            WHERE NOT EXISTS (SELECT 1 FROM listing_live l WHERE l.house_id = $1 AND l.commodity = $2 AND l.id = n.id)
           ON CONFLICT (house_id, id) DO UPDATE SET commodity = EXCLUDED.commodity, item_id = EXCLUDED.item_id,
             unit_price = EXCLUDED.unit_price, quantity = EXCLUDED.quantity, band = EXCLUDED.band
           RETURNING 1
         )
         SELECT count(*)::int AS n FROM a`,
        kind,
      )
    ).rows[0]!.n;
    await query(
      `INSERT INTO listing_mark (house_id, commodity, snapshot_at) VALUES ($1, $2, $3::timestamptz)
       ON CONFLICT (house_id, commodity) DO UPDATE SET snapshot_at = EXCLUDED.snapshot_at`,
      [...kind, at],
    );
    return result;
  });
}

/** Drops sale counts older than CONFIG.salesRetentionDays. */
export async function pruneSales(db: Db, now: Date, deadline?: Date): Promise<{ deletedRows: number }> {
  return boundedTx(db, deadline, async (query) => {
    const { rows } = await query<{ n: number }>(
      `WITH d AS (DELETE FROM sale_daily WHERE day < $1::date - $2::int RETURNING 1)
       SELECT count(*)::int AS n FROM d`,
      [now.toISOString().slice(0, 10), CONFIG.salesRetentionDays],
    );
    return { deletedRows: rows[0]?.n ?? 0 };
  });
}
