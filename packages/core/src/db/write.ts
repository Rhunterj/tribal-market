import { CONFIG } from "../config.js";
import { slotOf } from "../slots.js";
import type { ItemPoint } from "../types.js";
import type { Db } from "./db.js";
import { TABLES } from "./schema.js";

export type Kind = "items" | "commodities";

const MIN_RETENTION_DAYS = 14;
const MISS_RETRY_DAYS = 7;
const utcDate = (d: Date) => d.toISOString().slice(0, 10);

export async function getSnapshotMark(db: Db, houseId: number, kind: Kind): Promise<Date | null> {
  const { rows } = await db.query<{ last_modified: Date }>(
    "SELECT last_modified FROM snapshot_mark WHERE house_id = $1 AND kind = $2",
    [houseId, kind],
  );
  return rows[0]?.last_modified ?? null;
}

/**
 * Stores one hour of prices. Idempotent: a slot is only filled where it is NULL, and only newly filled
 * items feed rhythm and the daily row. Constant number of statements regardless of item count.
 */
export async function writeHour(
  db: Db,
  a: { houseId: number; kind: Kind; hour: Date; lastModified: Date; points: Map<number, ItemPoint> },
): Promise<{ newSlots: number }> {
  const ids: number[] = [];
  const markets: number[] = [];
  const lows: number[] = [];
  const qtys: number[] = [];
  for (const [id, p] of a.points) {
    ids.push(id);
    markets.push(p.market);
    lows.push(p.low);
    qtys.push(p.quantity);
  }
  const day = utcDate(a.hour);
  const idx = a.hour.getUTCHours() + 1; // Postgres arrays are 1-based
  const slot = slotOf(a.hour) + 1;
  const hourIso = a.hour.toISOString();

  return db.tx(async (tx) => {
    let newSlots = 0;
    if (ids.length > 0) {
      await tx.query(
        `INSERT INTO price_hourly (item_id, house_id, day, market, low, qty)
         SELECT id, $2, $3::date, array_fill(NULL::int, ARRAY[24]), array_fill(NULL::int, ARRAY[24]), array_fill(NULL::int, ARRAY[24])
         FROM unnest($1::int[]) AS id
         ON CONFLICT DO NOTHING`,
        [ids, a.houseId, day],
      );
      const filled = await tx.query<{ item_id: number }>(
        `UPDATE price_hourly p
            SET market[$7::int] = v.market, low[$7::int] = v.low, qty[$7::int] = v.qty
           FROM unnest($1::int[], $2::int[], $3::int[], $4::int[]) AS v(id, market, low, qty)
          WHERE p.item_id = v.id AND p.house_id = $5 AND p.day = $6::date AND p.market[$7::int] IS NULL
      RETURNING p.item_id`,
        [ids, markets, lows, qtys, a.houseId, day, idx],
      );
      const filledIds = filled.rows.map((r) => r.item_id);
      newSlots = filledIds.length;

      if (newSlots > 0) {
        const filledSet = new Set(filledIds);
        const rIds: number[] = [];
        const rMarkets: number[] = [];
        ids.forEach((id, i) => {
          if (filledSet.has(id)) {
            rIds.push(id);
            rMarkets.push(markets[i]!);
          }
        });
        // Rhythm: only items with a usable norm and enough history.
        const eligible = `SELECT v.id AS item_id, v.market::real / s.median14 AS ratio
                            FROM unnest($1::int[], $2::int[]) AS v(id, market)
                            JOIN item_state s ON s.item_id = v.id AND s.house_id = $3
                           WHERE s.median14 > 0 AND s.days_of_data >= $4`;
        const rhythmArgs = [rIds, rMarkets, a.houseId, CONFIG.minDays];
        await tx.query(
          `INSERT INTO rhythm (item_id, house_id, ratio_sum, n)
           SELECT e.item_id, $3, array_fill(0::real, ARRAY[168]), array_fill(0::smallint, ARRAY[168])
             FROM (${eligible}) e
           ON CONFLICT DO NOTHING`,
          rhythmArgs,
        );
        await tx.query(
          `UPDATE rhythm r
              SET ratio_sum[$5::int] = r.ratio_sum[$5::int] + e.ratio, n[$5::int] = r.n[$5::int] + 1
             FROM (${eligible}) e
            WHERE r.item_id = e.item_id AND r.house_id = $3`,
          [...rhythmArgs, slot],
        );
        // Daily row for the touched items, recomputed from the hourly arrays.
        await tx.query(
          `INSERT INTO price_daily (item_id, house_id, day, low, typical, high, avg_qty, samples)
           SELECT p.item_id, p.house_id, p.day, s.low, s.typical, s.high, s.avg_qty, s.samples
             FROM price_hourly p
            CROSS JOIN LATERAL (
              SELECT min(m) AS low,
                     round((percentile_cont(0.5) WITHIN GROUP (ORDER BY m::float8))::numeric)::int AS typical,
                     max(m) AS high,
                     (SELECT round(avg(q))::int FROM unnest(p.qty) AS q) AS avg_qty,
                     count(m)::smallint AS samples
                FROM unnest(p.market) AS m) s
            WHERE p.house_id = $1 AND p.day = $2::date AND p.item_id = ANY($3::int[]) AND s.samples > 0
           ON CONFLICT (item_id, house_id, day) DO UPDATE
             SET low = EXCLUDED.low, typical = EXCLUDED.typical, high = EXCLUDED.high,
                 avg_qty = EXCLUDED.avg_qty, samples = EXCLUDED.samples`,
          [a.houseId, day, filledIds],
        );
      }
    }
    await tx.query("INSERT INTO hour_log (house_id, hour) VALUES ($1, $2::timestamptz) ON CONFLICT DO NOTHING", [a.houseId, hourIso]);
    await tx.query(
      `INSERT INTO snapshot_mark (house_id, kind, last_modified) VALUES ($1, $2, $3::timestamptz)
       ON CONFLICT (house_id, kind) DO UPDATE SET last_modified = EXCLUDED.last_modified`,
      [a.houseId, a.kind, a.lastModified.toISOString()],
    );
    return { newSlots };
  });
}

/**
 * Recomputes item_state for every item of the house from the 14 days of hourly data ending at the house's last
 * observed hour (at or before `now`), the same window getHouseInfo counts observed hours in.
 * days_of_data is whole days elapsed from the item's first observed hour to that last hour.
 */
export async function refreshState(db: Db, houseId: number, now: Date): Promise<void> {
  const last = await db.query<{ hour: Date | null }>("SELECT max(hour) AS hour FROM hour_log WHERE house_id = $1 AND hour <= $2::timestamptz", [
    houseId,
    now.toISOString(),
  ]);
  const anchor = last.rows[0]?.hour ?? now;
  await db.query(
    `WITH flat AS (
       SELECT p.item_id, t.m, t.l, t.q,
              (p.day + (t.i - 1) * interval '1 hour') AT TIME ZONE 'UTC' AS ts
         FROM price_hourly p
        CROSS JOIN LATERAL unnest(p.market, p.low, p.qty) WITH ORDINALITY AS t(m, l, q, i)
        WHERE p.house_id = $1 AND p.day >= $3::date - 14 AND t.m IS NOT NULL
     ), recent AS (
       SELECT * FROM flat WHERE ts > $2::timestamptz - interval '14 days' AND ts <= $2::timestamptz
     ), agg AS (
       SELECT item_id,
              (array_agg(m ORDER BY ts DESC))[1] AS latest_market,
              (array_agg(l ORDER BY ts DESC))[1] AS latest_low,
              (array_agg(q ORDER BY ts DESC))[1] AS latest_qty,
              max(ts) AS latest_at,
              round((percentile_cont(0.5) WITHIN GROUP (ORDER BY m::float8))::numeric)::int AS median14,
              round((percentile_cont(0.5) WITHIN GROUP (ORDER BY l::float8))::numeric)::int AS median_low14,
              count(*)::int AS hours
         FROM recent GROUP BY item_id
     ), ids AS (
       SELECT item_id FROM agg UNION SELECT item_id FROM item_state WHERE house_id = $1
     ), first_day AS (
       SELECT item_id, min(day) AS d FROM price_daily WHERE house_id = $1 GROUP BY item_id
     ), first_seen AS (
       -- The first listed hour of the first day; that day's hourly row may be pruned (then the item is old anyway).
       SELECT f.item_id,
              ((f.d + COALESCE((SELECT min(t.i) - 1
                                  FROM price_hourly p CROSS JOIN LATERAL unnest(p.market) WITH ORDINALITY AS t(m, i)
                                 WHERE p.item_id = f.item_id AND p.house_id = $1 AND p.day = f.d AND t.m IS NOT NULL), 0)
                      * interval '1 hour') AT TIME ZONE 'UTC') AS ts
         FROM first_day f
     )
     INSERT INTO item_state (item_id, house_id, latest_market, latest_low, latest_qty, latest_at, median14, median_low14, days_of_data, hours_listed_14d)
     SELECT ids.item_id, $1, agg.latest_market, agg.latest_low, agg.latest_qty, agg.latest_at, agg.median14, agg.median_low14,
            COALESCE(GREATEST(floor(extract(epoch FROM $2::timestamptz - first_seen.ts) / 86400), 0)::int, 0), COALESCE(agg.hours, 0)
       FROM ids LEFT JOIN agg USING (item_id) LEFT JOIN first_seen USING (item_id)
     ON CONFLICT (item_id, house_id) DO UPDATE
       SET latest_market = EXCLUDED.latest_market, latest_low = EXCLUDED.latest_low, latest_qty = EXCLUDED.latest_qty,
           latest_at = EXCLUDED.latest_at, median14 = EXCLUDED.median14, median_low14 = EXCLUDED.median_low14,
           days_of_data = EXCLUDED.days_of_data, hours_listed_14d = EXCLUDED.hours_listed_14d`,
    [houseId, anchor.toISOString(), utcDate(anchor)],
  );
}

/** Drops hourly detail older than the retention (min 14 days). Daily, rhythm and state are kept forever. */
export async function prune(db: Db, now: Date, retentionDays: number = CONFIG.hourlyRetentionDays): Promise<{ deletedDays: number }> {
  const requested = Number.isFinite(retentionDays) ? Math.floor(retentionDays) : CONFIG.hourlyRetentionDays;
  const days = Math.max(MIN_RETENTION_DAYS, requested);
  const { rows } = await db.query<{ n: number }>(
    `WITH d AS (DELETE FROM price_hourly WHERE day < $1::date - $2::int RETURNING 1)
     SELECT count(*)::int AS n FROM d`,
    [utcDate(now), days],
  );
  return { deletedDays: rows[0]?.n ?? 0 };
}

export async function upsertItems(db: Db, items: { id: number; name: string; quality: number; icon: string | null }[]): Promise<void> {
  if (items.length === 0) return;
  const ids = items.map((i) => i.id);
  await db.tx(async (tx) => {
    await tx.query(
      `INSERT INTO item (id, name, quality, icon)
       SELECT * FROM unnest($1::int[], $2::text[], $3::smallint[], $4::text[])
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, quality = EXCLUDED.quality, icon = EXCLUDED.icon`,
      [ids, items.map((i) => i.name), items.map((i) => i.quality), items.map((i) => i.icon)],
    );
    await tx.query("DELETE FROM item_name_miss WHERE id = ANY($1::int[])", [ids]);
  });
}

/** Remembers ids whose name could not be fetched, so they are not retried for MISS_RETRY_DAYS. */
export async function recordNameMisses(db: Db, ids: number[], now: Date): Promise<void> {
  if (ids.length === 0) return;
  await db.query(
    `INSERT INTO item_name_miss (id, checked_at) SELECT id, $2::timestamptz FROM unnest($1::int[]) AS id
     ON CONFLICT (id) DO UPDATE SET checked_at = EXCLUDED.checked_at`,
    [ids, now.toISOString()],
  );
}

/** Ids tracked in item_state that have no item row yet and no name miss in the last 7 days. */
export async function unknownItemIds(db: Db, limit: number, now: Date = new Date()): Promise<number[]> {
  const { rows } = await db.query<{ item_id: number }>(
    `SELECT DISTINCT s.item_id FROM item_state s
      WHERE NOT EXISTS (SELECT 1 FROM item i WHERE i.id = s.item_id)
        AND NOT EXISTS (SELECT 1 FROM item_name_miss m WHERE m.id = s.item_id AND m.checked_at > $2::timestamptz - make_interval(days => $3::int))
      ORDER BY s.item_id LIMIT $1`,
    [limit, now.toISOString(), MISS_RETRY_DAYS],
  );
  return rows.map((r) => r.item_id);
}

export async function tableSizes(db: Db): Promise<{ table: string; bytes: number }[]> {
  const { rows } = await db.query<{ tbl: string; bytes: string | number }>(
    "SELECT t AS tbl, pg_total_relation_size(t::regclass)::float8 AS bytes FROM unnest($1::text[]) AS t",
    [[...TABLES]],
  );
  return rows.map((r) => ({ table: r.tbl, bytes: Number(r.bytes) }));
}
