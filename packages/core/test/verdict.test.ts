import { describe, expect, it } from "vitest";
import { blockOf } from "../src/slots.js";
import { blockAverages, nowVerdict, rhythmWindows } from "../src/verdict.js";

describe("nowVerdict", () => {
  const base = { daysOfData: 20, hoursListed14d: 300, hoursObserved14d: 336 };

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
    expect(nowVerdict({ ...base, latestMarket: null, median14: 1000 }).verdict).toBe("insufficient");
  });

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
