import { describe, expect, it } from "vitest";
import { heatCells, heatColor, heatmapStatus } from "./heat";

describe("heatColor", () => {
  it("is null for an invalid block", () => expect(heatColor(null)).toBeNull());
  it("is neutral at 1.0 and different below and above", () => {
    const neutral = heatColor(1);
    expect(heatColor(0.8)).not.toBe(neutral);
    expect(heatColor(1.2)).not.toBe(neutral);
    expect(heatColor(0.8)).not.toBe(heatColor(1.2));
  });
  it("saturates beyond the scale", () => {
    expect(heatColor(3)).toBe(heatColor(1.5));
    expect(heatColor(0.1)).toBe(heatColor(0.5));
  });
  it("gets stronger the further from the norm", () => {
    expect(heatColor(1.1)).not.toBe(heatColor(1.2));
  });
});

describe("heatCells", () => {
  const avg = Array.from({ length: 56 }, () => null as number | null);
  avg[6 * 8 + 6] = 1.12; // Sun 18:00-21:00
  avg[1 * 8 + 1] = 0.9; // Tue 03:00-06:00
  const cells = heatCells(avg);

  it("lays out 7 days of 8 blocks, Monday first", () => {
    expect(cells).toHaveLength(7);
    expect(cells.every((row) => row.length === 8)).toBe(true);
    expect(cells[0]![0]!.label).toBe("Mon 00:00-03:00");
  });
  it("words a valid block against the norm", () => {
    expect(cells[6]![6]!.title).toBe("Sun 18:00-21:00: +12% vs norm");
    expect(cells[1]![1]!.title).toBe("Tue 03:00-06:00: -10% vs norm");
    expect(cells[6]![6]!.color).not.toBeNull();
  });
  it("marks an invalid block as blank", () => {
    expect(cells[0]![0]!.title).toBe("Mon 00:00-03:00: not enough data");
    expect(cells[0]![0]!.color).toBeNull();
  });
});

describe("heatmapStatus", () => {
  it("is muted with the weeks line while history is short", () => {
    expect(heatmapStatus(2, false)).toEqual({ muted: true, note: "Weekly pattern appears after 3 weeks of history." });
  });
  it("shows colours with a noise line when history is enough but no pattern", () => {
    expect(heatmapStatus(4, false)).toEqual({
      muted: false,
      note: "No clear weekly pattern yet: the differences below are within normal noise.",
    });
  });
  it("adds no note when there is a clear pattern", () => expect(heatmapStatus(4, true)).toEqual({ muted: false, note: null }));
});
