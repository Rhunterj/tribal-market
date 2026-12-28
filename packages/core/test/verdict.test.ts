import { describe, expect, it } from "vitest";
import { blockOf } from "../src/slots.js";
import { blockAverages, isHouseStale, isThin, nowVerdict, rhythmWindows } from "../src/verdict.js";

const LAST_HOUR = new Date("2026-12-22T10:00:00Z");
const HOUR = 3600_000;

describe("nowVerdict", () => {
  const base = { daysOfData: 20, hoursListed14d: 300, hoursObserved14d: 336, latestAt: LAST_HOUR, dataHour: LAST_HOUR, listedAnchor: LAST_HOUR, now: null };

  it("is good at +10% and bad at -10%, inclusive", () => {
    const good = nowVerdict({ ...base, latestMarket: 1100, median14: 1000 });
    expect(good.verdict).toBe("good");
    expect(good.pct).toBeCloseTo(0.1, 10);
    expect(nowVerdict({ ...base, latestMarket: 900, median14: 1000 }).verdict).toBe("bad");
  });

  it("is normal just inside the thresholds", () => {
    expect(nowVerdict({ ...base, latestMarket: 1099, median14: 1000 }).verdict).toBe("normal");
    expect(nowVerdict({ ...base, latestMarket: 901, median14: 1000 }).verdict).toBe("normal");
  });

  it("is insufficient without usable prices", () => {
    expect(nowVerdict({ ...base, latestMarket: 5000, median14: 0 })).toEqual({ verdict: "insufficient", pct: null });
    expect(nowVerdict({ ...base, latestMarket: 5000, median14: null }).verdict).toBe("insufficient");
  });

  it("gives a thin market no verdict, however far the price is from the norm", () => {
    for (const latestQty of [0, 19]) {
      expect(nowVerdict({ ...base, latestQty, latestMarket: 500_000, median14: 1000 })).toEqual({ verdict: "insufficient", pct: null });
    }
    for (const latestQty of [20, null, undefined]) {
      expect(nowVerdict({ ...base, latestQty, latestMarket: 1100, median14: 1000 }).verdict).toBe("good");
    }
  });

  it("says unlisted or stale rather than thin", () => {
    const thin = { ...base, latestQty: 1, latestMarket: 1200, median14: 1000 };
    expect(nowVerdict({ ...thin, latestAt: new Date(LAST_HOUR.getTime() - 5 * HOUR) }).verdict).toBe("unlisted");
    expect(nowVerdict({ ...thin, now: new Date(LAST_HOUR.getTime() + 25 * HOUR) }).verdict).toBe("stale");
  });

  it("is unlisted, with no percentage, when the latest price is older than the house's last hour minus one hour", () => {
    // Listed for the first 6 of the last 14 days (passes the share rule), gone for 8 days.
    const gone = { ...base, hoursListed14d: 144, latestMarket: 1200, median14: 1000, latestAt: new Date(LAST_HOUR.getTime() - 8 * 24 * HOUR) };
    expect(nowVerdict(gone)).toEqual({ verdict: "unlisted", pct: null });
    expect(nowVerdict({ ...gone, latestAt: new Date(LAST_HOUR.getTime() - 2 * HOUR) })).toEqual({ verdict: "unlisted", pct: null });
    // One hour of tolerance: items and commodities can land in adjacent hour buckets.
    expect(nowVerdict({ ...gone, latestAt: new Date(LAST_HOUR.getTime() - HOUR) }).verdict).toBe("good");
  });

  it("is unlisted when there is no latest price, or no observed hour at all", () => {
    expect(nowVerdict({ ...base, latestMarket: null, latestAt: null, median14: 1000 })).toEqual({ verdict: "unlisted", pct: null });
    expect(nowVerdict({ ...base, latestMarket: 1200, median14: 1000, listedAnchor: null })).toEqual({ verdict: "unlisted", pct: null });
  });

  it("judges 'listed' against the hour the state was refreshed to, not the house's last observed hour", () => {
    // hour_log is two hours ahead of every latest_at (one snapshot kind failed, or the refresh lags): nothing is known about the items.
    const ahead = { ...base, latestMarket: 1200, median14: 1000 }; // the house's last observed hour is not an input here at all
    expect(nowVerdict(ahead).verdict).toBe("good");
    // An item two hours behind the newest latest_at is unlisted.
    expect(nowVerdict({ ...ahead, latestAt: new Date(LAST_HOUR.getTime() - 2 * HOUR) })).toEqual({ verdict: "unlisted", pct: null });
    // Staleness is the age of the hour the prices come from (dataHour).
    expect(nowVerdict({ ...ahead, now: new Date(LAST_HOUR.getTime() + 24 * HOUR + 1) })).toEqual({ verdict: "stale", pct: null });
  });

  it("says unlisted rather than not enough data for a thin item that is gone", () => {
    expect(nowVerdict({ ...base, daysOfData: 1, latestMarket: 1200, median14: 1000, latestAt: new Date(LAST_HOUR.getTime() - 5 * HOUR) }).verdict).toBe("unlisted");
  });

  it("is stale, with no percentage, when the house's last hour is older than staleHours at `now`", () => {
    const item = { ...base, latestMarket: 2000, median14: 1000 };
    expect(nowVerdict({ ...item, now: new Date(LAST_HOUR.getTime() + 24 * HOUR) }).verdict).toBe("good");
    expect(nowVerdict({ ...item, now: new Date(LAST_HOUR.getTime() + 24 * HOUR + 1) })).toEqual({ verdict: "stale", pct: null });
    // `now: null` leaves staleness to the consumer (the addon judges the file's age itself).
    expect(nowVerdict({ ...item, now: null }).verdict).toBe("good");
  });
});

describe("isHouseStale", () => {
  it("is stale only past CONFIG.staleHours after the last observed hour", () => {
    expect(isHouseStale(LAST_HOUR, new Date(LAST_HOUR.getTime() + 24 * HOUR))).toBe(false);
    expect(isHouseStale(LAST_HOUR, new Date(LAST_HOUR.getTime() + 24 * HOUR + 1))).toBe(true);
    expect(isHouseStale(null, LAST_HOUR)).toBe(false);
  });
});

describe("nowVerdict listing coverage", () => {
  const base = { daysOfData: 20, hoursListed14d: 300, hoursObserved14d: 336, latestAt: LAST_HOUR, dataHour: LAST_HOUR, listedAnchor: LAST_HOUR, now: null };

  it("is insufficient with too little history or listing coverage", () => {
    expect(nowVerdict({ ...base, daysOfData: 2, latestMarket: 2000, median14: 1000 }).verdict).toBe("insufficient");
    expect(nowVerdict({ ...base, hoursListed14d: 111, latestMarket: 2000, median14: 1000 }).verdict).toBe("insufficient");
    expect(nowVerdict({ ...base, hoursListed14d: 112, latestMarket: 2000, median14: 1000 }).verdict).toBe("good");
    expect(nowVerdict({ ...base, hoursObserved14d: 0, hoursListed14d: 0, latestMarket: 2000, median14: 1000 }).verdict).toBe("insufficient");
  });
});

describe("rhythmWindows", () => {
  const SUN_18 = 6 * 24 + 18;
  const TUE_03 = 1 * 24 + 3;

  function build(n = 4, overrides: Record<number, number> = {}) {
    const ratioSum = Array.from({ length: 168 }, (_, slot) => n * (overrides[slot] ?? 1.0));
    return { ratioSum, n: Array<number>(168).fill(n), weeksOfData: 4 };
  }

  it("finds the best and worst blocks and their spread", () => {
    const overrides: Record<number, number> = {};
    for (let h = 0; h < 3; h++) {
      overrides[SUN_18 + h] = 1.2;
      overrides[TUE_03 + h] = 0.9;
    }
    const result = rhythmWindows(build(4, overrides));
    expect(result?.best).toBe(blockOf(SUN_18));
    expect(result?.worst).toBe(blockOf(TUE_03));
    expect(result?.spread).toBeCloseTo(0.3, 10);
  });

  it("returns null with fewer than 3 weeks of data", () => {
    expect(rhythmWindows({ ...build(), weeksOfData: 2 })).toBeNull();
  });

  it("returns null when the best-to-worst gap is under 5%", () => {
    const overrides: Record<number, number> = {};
    for (let h = 0; h < 3; h++) overrides[SUN_18 + h] = 1.04;
    expect(rhythmWindows(build(4, overrides))).toBeNull();
  });

  it("returns null when slots have too few samples", () => {
    expect(rhythmWindows(build(2))).toBeNull();
  });

  it("returns null for empty arrays", () => {
    expect(rhythmWindows({ ratioSum: Array(168).fill(0), n: Array(168).fill(0), weeksOfData: 4 })).toBeNull();
  });

  it("returns null with fewer than 28 valid blocks", () => {
    const b = build(4, { [SUN_18]: 1.2, [SUN_18 + 1]: 1.2, [SUN_18 + 2]: 1.2 });
    // leave only 1 valid slot in 29 blocks, so 27 blocks stay valid
    for (let block = 0; block < 29; block++) {
      b.n[block * 3] = 0;
      b.n[block * 3 + 1] = 0;
    }
    expect(rhythmWindows(b)).toBeNull();
  });
});

describe("blockAverages", () => {
  it("averages the valid slots of each 3-hour block and leaves invalid blocks null", () => {
    const ratioSum = Array<number>(168).fill(0);
    const n = Array<number>(168).fill(0);
    // block 0: three valid slots averaging (1.0 + 1.2 + 1.4) / 3 = 1.2
    [1.0, 1.2, 1.4].forEach((ratio, i) => {
      n[i] = 4;
      ratioSum[i] = 4 * ratio;
    });
    // block 1: two valid slots (enough) and one under-sampled slot that must be ignored
    n[3] = 3;
    ratioSum[3] = 3 * 0.8;
    n[4] = 5;
    ratioSum[4] = 5 * 1.0;
    n[5] = 2;
    ratioSum[5] = 2 * 9;
    // block 2: only one valid slot, so the block is invalid
    n[6] = 4;
    ratioSum[6] = 4 * 1.1;

    const avg = blockAverages(ratioSum, n);
    expect(avg).toHaveLength(56);
    expect(avg[0]).toBeCloseTo(1.2, 10);
    expect(avg[1]).toBeCloseTo(0.9, 10);
    expect(avg[2]).toBeNull();
    expect(avg[3]).toBeNull();
  });
});

describe("isThin", () => {
  it("flags quantities under 20", () => {
    for (const q of [0, 1, 19]) expect(isThin(q)).toBe(true);
  });
  it("does not flag 20 or more, or an unknown quantity", () => {
    for (const q of [20, 5000, null, undefined]) expect(isThin(q)).toBe(false);
  });
});
