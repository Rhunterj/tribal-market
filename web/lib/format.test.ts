import { describe, expect, it } from "vitest";
import { formatMoney, formatPct, formatQty } from "./format";

describe("formatMoney", () => {
  it.each([
    [842000, "84g 20s"],
    [842050, "84g 20s"],
    [305, "3s 5c"],
    [12, "12c"],
    [10000, "1g"],
    [10005, "1g"],
    [10100, "1g 1s"],
    [0, "0c"],
  ])("formats %i copper as %s", (copper, expected) => {
    expect(formatMoney(copper)).toBe(expected);
  });
});

describe("formatPct", () => {
  it.each([
    [0.184, "+18%"],
    [-0.07, "-7%"],
    [0, "0%"],
    [-0.004, "0%"],
    [0.004, "0%"],
  ])("formats %f as %s", (pct, expected) => {
    expect(formatPct(pct)).toBe(expected);
  });
});

describe("formatQty", () => {
  it.each([
    [12.3333, "12"],
    [28842, "28,842"],
    [0, "0"],
    [999.6, "1,000"],
  ])("formats %f as %s", (q, expected) => expect(formatQty(q)).toBe(expected));
});
