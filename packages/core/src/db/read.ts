import { searchTokens } from "../search.js";
import { CONFIG } from "../config.js";
import type { AddonRow } from "../types.js";
import { nowVerdict, rhythmWindows } from "../verdict.js";
import type { Db } from "./db.js";

export type ItemSummary = {
  id: number;
  name: string | null;
  quality: number | null;
  icon: string | null;
  latestMarket: number | null;
  latestLow: number | null;
  latestQty: number | null;
  latestAt: Date | null;
  median14: number | null;
  daysOfData: number;
  hoursListed14d: number;
};
/**
 * lastHour: the last observed hour (observed-hours counts, history coverage). stateHour: the newest latest_at of the house's
 * item_state, the hour the prices come from and what "currently listed" is judged against. dataHour: stateHour, else lastHour
 * when there is no state at all; everything that says how old the data is (staleness, banner, the file's snapshotAt) uses it.
 */
export type HouseInfo = { firstHour: Date | null; lastHour: Date | null; stateHour: Date | null; dataHour: Date | null; hoursObserved14d: number; weeksOfData: number };
export type HourlyPoint = { t: number; market: number | null; low: number | null; qty: number | null };
export type DailyPoint = { day: string; low: number; typical: number; high: number; avgQty: number };
export type ItemDetail = {
  summary: ItemSummary;
  hourly: HourlyPoint[];
  daily: DailyPoint[];
  rhythm: { ratioSum: number[]; n: number[] } | null;
};

const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

type SummaryRow = {
  id: number;
  name: string | null;
  quality: number | null;
  icon: string | null;
  latest_market: number | null;
  latest_low: number | null;
  latest_qty: number | null;
  latest_at: Date | null;
  median14: number | null;
  days_of_data: number | null;
  hours_listed_14d: number | null;
};

const toSummary = (r: SummaryRow): ItemSummary => ({
  id: r.id,
  name: r.name,
  quality: r.quality,
  icon: r.icon,
  latestMarket: r.latest_market,
  latestLow: r.latest_low,
  latestQty: r.latest_qty,
  latestAt: r.latest_at,
  median14: r.median14,
  daysOfData: r.days_of_data ?? 0,
  hoursListed14d: r.hours_listed_14d ?? 0,
});

/** Tracked items (those with an item_state row) of one house, names joined when known. */
const TRACKED = `SELECT s.item_id AS id, i.name, i.quality, i.icon, s.latest_market, s.latest_low, s.latest_qty, s.latest_at,
                        s.median14, s.days_of_data, s.hours_listed_14d
                   FROM item_state s LEFT JOIN item i ON i.id = s.item_id
                  WHERE s.house_id = $1`;

/**
 * Observed range of the house up to `now`. hoursObserved14d counts the 14 days ending at the last observed hour,
 * the window refreshState counts each item's listed hours in, so the listed share does not drift with request time.
 */
export async function getHouseInfo(db: Db, houseId: number, now: Date): Promise<HouseInfo> {
  const { rows } = await db.query<{ first_hour: Date | null; last_hour: Date | null; state_hour: Date | null; observed: number }>(
    `WITH h AS (SELECT hour FROM hour_log WHERE house_id = $1 AND hour <= $2::timestamptz),
          l AS (SELECT max(hour) AS last_hour FROM h)
     SELECT (SELECT min(hour) FROM h) AS first_hour, l.last_hour,
            (SELECT max(latest_at) FROM item_state WHERE house_id = $1) AS state_hour,
            (SELECT count(*) FROM h WHERE h.hour > l.last_hour - interval '14 days')::int AS observed
       FROM l`,
    [houseId, now.toISOString()],
  );
  const r = rows[0];
  const firstHour = r?.first_hour ?? null;
  const lastHour = r?.last_hour ?? null;
  const weeksOfData = firstHour && lastHour ? (lastHour.getTime() - firstHour.getTime()) / WEEK_MS : 0;
  const stateHour = r?.state_hour ?? null;
  return { firstHour, lastHour, stateHour, dataHour: stateHour ?? lastHour, hoursObserved14d: r?.observed ?? 0, weeksOfData };
}

const escapeLike = (q: string) => q.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function searchItems(db: Db, houseId: number, q: string, limit: number): Promise<ItemSummary[]> {
  const tokens = searchTokens(q);
  if (tokens.length === 0) return [];
  // Every word must appear in the name, compared without apostrophes. $1 house, $2 limit, $3 prefix of the first word, $4.. words.
  // An item Blizzard has no name for is searched under the label the site shows for it, "Item #<id>".
  const plainName = `replace(coalesce(i.name, 'Item #' || s.item_id), '''', '')`;
  const where = tokens.map((_, n) => `${plainName} ILIKE $${n + 4} ESCAPE '\\'`).join(" AND ");
  const { rows } = await db.query<SummaryRow>(
    // Names that start with the first word come first: that is what someone typing a name expects to see suggested.
    `${TRACKED} AND ${where} ORDER BY (${plainName} ILIKE $3 ESCAPE '\\') DESC, i.name, s.item_id LIMIT $2`,
    [houseId, limit, `${escapeLike(tokens[0]!)}%`, ...tokens.map((t) => `%${escapeLike(t)}%`)],
  );
  return rows.map(toSummary);
}

export async function getItemStates(db: Db, houseId: number, ids: number[]): Promise<ItemSummary[]> {
  if (ids.length === 0) return [];
  const { rows } = await db.query<SummaryRow>(`${TRACKED} AND s.item_id = ANY($2::int[]) ORDER BY s.item_id`, [houseId, ids]);
  return rows.map(toSummary);
}

/**
 * Items with a good/bad/normal "now" verdict (currently listed, enough data), with the percentage against the 14-day norm.
 * `now` null leaves the house's staleness to the consumer (see nowVerdict).
 */
async function withVerdicts(db: Db, houseId: number, house: HouseInfo, now: Date | null): Promise<{ item: ItemSummary; pct: number }[]> {
  const { rows } = await db.query<SummaryRow>(`${TRACKED} AND s.latest_market IS NOT NULL AND s.median14 IS NOT NULL`, [houseId]);
  const out: { item: ItemSummary; pct: number }[] = [];
  for (const row of rows) {
    const item = toSummary(row);
    const { verdict, pct } = nowVerdict({ ...item, hoursObserved14d: house.hoursObserved14d, dataHour: house.dataHour, listedAnchor: house.stateHour, now });
    if ((verdict === "good" || verdict === "bad" || verdict === "normal") && pct !== null) out.push({ item, pct });
  }
  return out;
}

/**
 * Largest absolute percentage against the norm first. Left out: items without a verdict (thin, not listed, stale house),
 * markets under CONFIG.moverMinUnits, moves under CONFIG.moverMinCopper (pennies make huge percentages) and known gear.
 */
export async function getMovers(db: Db, houseId: number, limit: number, now: Date = new Date()): Promise<ItemSummary[]> {
  const all = await withVerdicts(db, houseId, await getHouseInfo(db, houseId, now), now);
  const deep = all.filter(
    ({ item }) => (item.latestQty ?? 0) >= CONFIG.moverMinUnits && Math.abs(item.latestMarket! - item.median14!) >= CONFIG.moverMinCopper,
  );
  // Through to_jsonb so a database without the equippable column yields no gear, not an error.
  const gearRows = await db.query<{ id: number }>(
    "SELECT i.id FROM item i WHERE i.id = ANY($1::int[]) AND (to_jsonb(i)->>'equippable')::boolean",
    [deep.map((x) => x.item.id)],
  );
  const gear = new Set(gearRows.rows.map((r) => r.id));
  const movers = deep.filter((x) => !gear.has(x.item.id));
  movers.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct) || a.item.id - b.item.id);
  return movers.slice(0, limit).map((x) => x.item);
}

export async function getItemDetail(db: Db, houseId: number, id: number, now: Date): Promise<ItemDetail | null> {
  const found = await db.query<SummaryRow>(
    `SELECT $2::int AS id, i.name, i.quality, i.icon, s.latest_market, s.latest_low, s.latest_qty, s.latest_at,
            s.median14, s.days_of_data, s.hours_listed_14d, (s.item_id IS NOT NULL OR i.id IS NOT NULL) AS known
       FROM (SELECT 1) one
       LEFT JOIN item i ON i.id = $2::int
       LEFT JOIN item_state s ON s.item_id = $2::int AND s.house_id = $1`,
    [houseId, id],
  );
  const row = found.rows[0] as (SummaryRow & { known: boolean }) | undefined;
  if (!row?.known) return null;

  const endHour = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
  const startHour = Math.floor((now.getTime() - CONFIG.hourlyRetentionDays * DAY_MS) / HOUR_MS) * HOUR_MS;
  const [hourlyRows, dailyRows, rhythmRows] = await Promise.all([
    db.query<{ day: string; market: (number | null)[]; low: (number | null)[]; qty: (number | null)[] }>(
      `SELECT day::text AS day, market, low, qty FROM price_hourly
        WHERE item_id = $1 AND house_id = $2 AND day >= $3::date AND day <= $4::date`,
      [id, houseId, new Date(startHour).toISOString().slice(0, 10), new Date(endHour).toISOString().slice(0, 10)],
    ),
    db.query<{ day: string; low: number; typical: number; high: number; avg_qty: number | null }>(
      "SELECT day::text AS day, low, typical, high, avg_qty FROM price_daily WHERE item_id = $1 AND house_id = $2 ORDER BY day",
      [id, houseId],
    ),
    db.query<{ ratio_sum: number[]; n: number[] }>("SELECT ratio_sum, n FROM rhythm WHERE item_id = $1 AND house_id = $2", [id, houseId]),
  ]);

  const byDay = new Map(hourlyRows.rows.map((r) => [r.day, r]));
  const hourly: HourlyPoint[] = [];
  for (let t = startHour; t <= endHour; t += HOUR_MS) {
    const d = new Date(t);
    const r = byDay.get(d.toISOString().slice(0, 10));
    const h = d.getUTCHours();
    hourly.push({ t, market: r?.market[h] ?? null, low: r?.low[h] ?? null, qty: r?.qty[h] ?? null });
  }
  const rhythm = rhythmRows.rows[0];
  return {
    summary: toSummary(row),
    hourly,
    daily: dailyRows.rows.map((r) => ({ day: r.day, low: r.low, typical: r.typical, high: r.high, avgQty: r.avg_qty ?? 0 })),
    rhythm: rhythm ? { ratioSum: rhythm.ratio_sum, n: rhythm.n } : null,
  };
}

/**
 * One row per currently listed item with enough data for a verdict, plus the house info they were judged against;
 * best/worst are 3-hour block indexes (null without a clear weekly pattern). A stale house still yields rows: the
 * file carries snapshotAt and the addon refuses verdicts on old data itself.
 */
export async function getAddonRows(db: Db, houseId: number, now: Date): Promise<{ rows: AddonRow[]; house: HouseInfo }> {
  const house = await getHouseInfo(db, houseId, now);
  const [verdicts, lowMedians, rhythms] = await Promise.all([
    withVerdicts(db, houseId, house, null),
    // Through to_jsonb so a database whose collector has not yet added the column (deploy order) yields NULLs, not an error.
    db.query<{ item_id: number; median_low14: number | null }>(
      "SELECT s.item_id, (to_jsonb(s)->>'median_low14')::int AS median_low14 FROM item_state s WHERE s.house_id = $1",
      [houseId],
    ),
    db.query<{ item_id: number; ratio_sum: number[]; n: number[] }>("SELECT item_id, ratio_sum, n FROM rhythm WHERE house_id = $1", [houseId]),
  ]);
  const lowById = new Map(lowMedians.rows.map((r) => [r.item_id, r.median_low14]));
  const rhythmById = new Map(rhythms.rows.map((r) => [r.item_id, r]));
  const rows = verdicts.map(({ item }) => {
    const r = rhythmById.get(item.id);
    const windows = r ? rhythmWindows({ ratioSum: r.ratio_sum, n: r.n, weeksOfData: house.weeksOfData }) : null;
    return { id: item.id, market: item.latestMarket!, median: item.median14!, nl: lowById.get(item.id) ?? null, best: windows?.best ?? null, worst: windows?.worst ?? null };
  });
  return { rows, house };
}

/** The addon file's snapshotAt: the hour the prices come from, in Unix seconds (0 when there is no data). */
export function snapshotAtSeconds(house: Pick<HouseInfo, "dataHour">): number {
  return Math.floor((house.dataHour?.getTime() ?? 0) / 1000);
}
