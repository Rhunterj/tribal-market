import { CONFIG } from "./config.js";

/**
 * "unlisted": the item is not in the house's latest snapshot, so its last price is history, not a listing.
 * "stale": the house itself has not been observed for more than CONFIG.staleHours; nothing is judged.
 */
export type NowVerdict = "good" | "bad" | "normal" | "insufficient" | "unlisted" | "stale";

const HOUR_MS = 3600_000;
/** Items and commodities are separate snapshots and can land in adjacent hour buckets. */
const LISTED_TOLERANCE_MS = HOUR_MS;

/** True when the house's last observed hour is more than CONFIG.staleHours before `now`. No data at all is not "stale". */
export function isHouseStale(lastHour: Date | null, now: Date): boolean {
  return lastHour !== null && now.getTime() - lastHour.getTime() > CONFIG.staleHours * HOUR_MS;
}

/** True when the item's latest price is from the anchor hour (or the hour before it). The anchor is the hour the state was last refreshed to (the newest latest_at of the house), see HouseInfo.stateHour. */
export function isCurrentlyListed(latestAt: Date | null, anchor: Date | null): boolean {
  return latestAt !== null && anchor !== null && latestAt.getTime() >= anchor.getTime() - LISTED_TOLERANCE_MS;
}

/**
 * The one "now vs norm" verdict, used by the web badge, /api/items, movers and the addon file.
 * `dataHour` is the hour the prices come from (staleness; HouseInfo.dataHour); `listedAnchor` is the newest latest_at of
 * the house's item_state, the hour the state was refreshed to (listed or not): a snapshot kind that failed, or a lagging
 * refresh, moves the last observed hour but not what is known about the items. `now` is the request time, or null to leave staleness to the
 * consumer (the addon file: the game judges the file's age itself).
 */
export function nowVerdict(s: {
  latestMarket: number | null;
  latestQty?: number | null;
  latestAt: Date | null;
  median14: number | null;
  daysOfData: number;
  hoursListed14d: number;
  hoursObserved14d: number;
  dataHour: Date | null;
  listedAnchor: Date | null;
  now: Date | null;
}): { verdict: NowVerdict; pct: number | null } {
  if (s.now !== null && isHouseStale(s.dataHour, s.now)) return { verdict: "stale", pct: null };
  const { latestMarket, median14 } = s;
  if (latestMarket === null || !isCurrentlyListed(s.latestAt, s.listedAnchor)) return { verdict: "unlisted", pct: null };
  // A thin market's price is one or two sellers' asking price: nothing to judge.
  if (isThin(s.latestQty)) return { verdict: "insufficient", pct: null };
  if (
    median14 === null ||
    median14 <= 0 ||
    s.daysOfData < CONFIG.minDays ||
    s.hoursObserved14d <= 0 ||
    s.hoursListed14d / s.hoursObserved14d < CONFIG.minListedShare
  ) {
    return { verdict: "insufficient", pct: null };
  }
  const pct = latestMarket / median14 - 1;
  // Integer comparison: floating-point pct misses the exact ±10% boundaries.
  const goodPercent = 100 + Math.round(CONFIG.goodPct * 100);
  const badPercent = 100 + Math.round(CONFIG.badPct * 100);
  if (latestMarket * 100 >= median14 * goodPercent) return { verdict: "good", pct };
  if (latestMarket * 100 <= median14 * badPercent) return { verdict: "bad", pct };
  return { verdict: "normal", pct };
}

/** Fewer than CONFIG.thinUnits units listed: the price is only one or two sellers' asking price. Unknown is not flagged. */
export function isThin(quantity: number | null | undefined): boolean {
  return typeof quantity === "number" && quantity < CONFIG.thinUnits;
}

const SLOTS_PER_BLOCK = 3;
const MIN_VALID_SLOTS_PER_BLOCK = 2;
const MIN_VALID_BLOCKS = 28;

/** Average ratio to norm of each of the 56 three-hour blocks; null where fewer than 2 of its slots have enough samples. */
export function blockAverages(ratioSum: number[], n: number[]): (number | null)[] {
  return Array.from({ length: 168 / SLOTS_PER_BLOCK }, (_, block) => {
    let sum = 0;
    let valid = 0;
    for (let slot = block * SLOTS_PER_BLOCK; slot < (block + 1) * SLOTS_PER_BLOCK; slot++) {
      const count = n[slot] ?? 0;
      if (count >= CONFIG.rhythmMinSamples) {
        sum += (ratioSum[slot] ?? 0) / count;
        valid++;
      }
    }
    return valid < MIN_VALID_SLOTS_PER_BLOCK ? null : sum / valid;
  });
}

export function rhythmWindows(r: {
  ratioSum: number[];
  n: number[];
  weeksOfData: number;
}): { best: number; worst: number; spread: number } | null {
  if (r.weeksOfData < CONFIG.rhythmMinWeeks) return null;

  let best = -1;
  let worst = -1;
  let bestValue = -Infinity;
  let worstValue = Infinity;
  let validBlocks = 0;

  blockAverages(r.ratioSum, r.n).forEach((value, block) => {
    if (value === null) return;
    validBlocks++;
    if (value > bestValue) {
      bestValue = value;
      best = block;
    }
    if (value < worstValue) {
      worstValue = value;
      worst = block;
    }
  });

  if (validBlocks < MIN_VALID_BLOCKS) return null;
  const spread = bestValue - worstValue;
  if (spread < CONFIG.rhythmMinSpread) return null;
  return { best, worst, spread };
}
