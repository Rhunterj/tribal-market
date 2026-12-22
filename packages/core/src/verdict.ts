import { CONFIG } from "./config.js";

export type NowVerdict = "good" | "bad" | "normal" | "insufficient";

export function nowVerdict(s: {
  latestMarket: number | null;
  median14: number | null;
  daysOfData: number;
  hoursListed14d: number;
  hoursObserved14d: number;
}): { verdict: NowVerdict; pct: number | null } {
  const { latestMarket, median14 } = s;
  if (
    latestMarket === null ||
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

const SLOTS_PER_BLOCK = 3;
const MIN_VALID_SLOTS_PER_BLOCK = 2;
const MIN_VALID_BLOCKS = 28;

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

  for (let block = 0; block < 168 / SLOTS_PER_BLOCK; block++) {
    let sum = 0;
    let valid = 0;
    for (let slot = block * SLOTS_PER_BLOCK; slot < (block + 1) * SLOTS_PER_BLOCK; slot++) {
      const n = r.n[slot] ?? 0;
      if (n >= CONFIG.rhythmMinSamples) {
        sum += (r.ratioSum[slot] ?? 0) / n;
        valid++;
      }
    }
    if (valid < MIN_VALID_SLOTS_PER_BLOCK) continue;
    validBlocks++;
    const value = sum / valid;
    if (value > bestValue) {
      bestValue = value;
      best = block;
    }
    if (value < worstValue) {
      worstValue = value;
      worst = block;
    }
  }

  if (validBlocks < MIN_VALID_BLOCKS) return null;
  const spread = bestValue - worstValue;
  if (spread < CONFIG.rhythmMinSpread) return null;
  return { best, worst, spread };
}
