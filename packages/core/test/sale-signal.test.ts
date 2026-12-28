import { describe, expect, it } from "vitest";
import { saleSignal, type SaleStats } from "../src/index.js";

const stats = (over: Partial<SaleStats> = {}): SaleStats => ({ soldUnits: 0, soldValue: 0, leftEarly: 0, ranOut: 0, ranOutDays: 2, ...over });

describe("saleSignal", () => {
  it("is sells with a floored average price once anything was sold", () => {
    expect(saleSignal(stats({ soldUnits: 3, soldValue: 100 }))).toEqual({ kind: "sells", soldUnits: 3, avgPrice: 33 });
  });
  it("stays sells however much ran out", () => {
    expect(saleSignal(stats({ soldUnits: 1, soldValue: 40, ranOut: 500 }))).toEqual({ kind: "sells", soldUnits: 1, avgPrice: 40 });
  });
  it("is dead at exactly 10 units with 10% leaving early", () => {
    expect(saleSignal(stats({ ranOut: 9, leftEarly: 1 }))).toEqual({ kind: "dead", ranOut: 9 });
  });
  it("is nothing when more than 10% left early", () => {
    expect(saleSignal(stats({ ranOut: 8, leftEarly: 2 }))).toBeNull();
  });
  it("is nothing when listings ran out on one day only", () => {
    expect(saleSignal(stats({ ranOut: 40, ranOutDays: 1 }))).toBeNull();
  });
  it("is nothing under 10 units", () => {
    expect(saleSignal(stats({ ranOut: 9 }))).toBeNull();
  });
  it("is nothing without stats", () => {
    expect(saleSignal(stats())).toBeNull();
    expect(saleSignal(null)).toBeNull();
    expect(saleSignal(undefined)).toBeNull();
  });
});
