import { describe, expect, it } from "vitest";
import { bandPaths, linePaths, tickCount, tickIndexes, xAt, yDomain } from "./series";

const x = (i: number) => i * 10;
const y = (v: number) => 100 - v;

describe("linePaths", () => {
  it("draws one continuous path when there are no gaps", () => {
    expect(linePaths([1, 2, 3], x, y)).toEqual([{ d: "M0 99L10 98L20 97", lone: false }]);
  });

  it("breaks the line at a gap instead of joining across it", () => {
    const paths = linePaths([1, 2, null, null, 5, 6], x, y);
    expect(paths.map((p) => p.d)).toEqual(["M0 99L10 98", "M40 95L50 94"]);
  });

  it("marks a single isolated point as lone", () => {
    expect(linePaths([null, 4, null, 5, 6], x, y)).toEqual([
      { d: "M10 96", lone: true },
      { d: "M30 95L40 94", lone: false },
    ]);
  });

  it("returns nothing for an all-gap series", () => {
    expect(linePaths([null, null], x, y)).toEqual([]);
  });
});

describe("bandPaths", () => {
  it("fills between lower and upper per run and splits at gaps", () => {
    const bands = bandPaths([1, 2, null, 3], [5, 6, null, 7], x, y);
    expect(bands).toEqual(["M0 99L10 98L10 94L0 95Z", "M30 97L30 93Z"]);
  });

  it("treats a point missing either bound as a gap", () => {
    expect(bandPaths([1, null, 3], [2, 5, 4], x, y)).toEqual(["M0 99L0 98Z", "M20 97L20 96Z"]);
  });
});

describe("xAt", () => {
  it("spreads points across the width", () => {
    const at = xAt(5, 10, 110);
    expect([at(0), at(4)]).toEqual([10, 110]);
  });

  it("centres a single point", () => {
    expect(xAt(1, 10, 110)(0)).toBe(60);
  });
});

describe("yDomain", () => {
  it("pads the range", () => {
    const [lo, hi] = yDomain([100, 200]);
    expect(lo).toBeLessThan(100);
    expect(hi).toBeGreaterThan(200);
  });

  it("never goes below zero", () => {
    expect(yDomain([1, 1000])[0]).toBe(0);
  });

  it("gives a flat series a non-empty range", () => {
    const [lo, hi] = yDomain([500, 500, 500]);
    expect(hi).toBeGreaterThan(lo);
  });

  it("falls back to a default range when there is no data", () => {
    const [lo, hi] = yDomain([]);
    expect(hi).toBeGreaterThan(lo);
  });
});

describe("tickCount", () => {
  it("fits fewer x labels into narrow charts", () => {
    expect(tickCount(320)).toBe(3);
    expect(tickCount(800)).toBe(6);
  });
  it("never goes below 2 or above 6", () => {
    expect(tickCount(50)).toBe(2);
    expect(tickCount(5000)).toBe(6);
  });
});

describe("tickIndexes", () => {
  it("spreads indexes evenly including both ends", () => expect(tickIndexes(101, 3)).toEqual([0, 50, 100]));
  it("de-duplicates for short series", () => {
    expect(tickIndexes(1, 5)).toEqual([0]);
    expect(tickIndexes(3, 5)).toEqual([0, 1, 2]);
    expect(tickIndexes(0, 5)).toEqual([]);
  });
});
