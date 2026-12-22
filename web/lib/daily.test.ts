import { describe, expect, it } from "vitest";
import { withDayGaps } from "./daily";

const d = (day: string) => ({ day, low: 1, typical: 2, high: 3, avgQty: 4 });

describe("withDayGaps", () => {
  it("inserts a null for every missing calendar day", () => {
    const out = withDayGaps([d("2026-12-20"), d("2026-12-23")]);
    expect(out.map((x) => x.day)).toEqual(["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23"]);
    expect(out.map((x) => x.point !== null)).toEqual([true, false, false, true]);
  });
  it("handles month boundaries", () => {
    expect(withDayGaps([d("2026-12-31"), d("2027-01-02")]).map((x) => x.day)).toEqual(["2026-12-31", "2027-01-01", "2027-01-02"]);
  });
  it("handles empty and single input", () => {
    expect(withDayGaps([])).toEqual([]);
    expect(withDayGaps([d("2026-12-20")])).toHaveLength(1);
  });
});
