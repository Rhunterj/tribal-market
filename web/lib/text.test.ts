import { describe, expect, it } from "vitest";
import { ageText, chartSummary, collectingNote, coverageText, dayLabel, hourLabel, historyText, itemName, qualityColor, rhythmSentence, VERDICT_BADGE, verdictLine } from "./text";

describe("itemName", () => {
  it("uses the name when known", () => expect(itemName({ id: 5, name: "Black Lotus" })).toBe("Black Lotus"));
  it("falls back to the id", () => expect(itemName({ id: 5, name: null })).toBe("Item #5"));
});

describe("VERDICT_BADGE", () => {
  it("uses the exact badge copy", () => {
    expect(VERDICT_BADGE).toEqual({
      good: "GOOD TIME TO SELL",
      bad: "BAD TIME TO SELL",
      normal: "NORMAL",
      insufficient: "NOT ENOUGH DATA",
    });
  });
});

describe("verdictLine", () => {
  it("states price and percentage against the 14-day norm", () => {
    expect(verdictLine(842000, 0.184)).toBe("Listed at 84g 20s (+18% vs 14-day norm)");
  });
  it("makes no percentage claim without a verdict", () => {
    expect(verdictLine(842000, null)).toBe("Listed at 84g 20s");
  });
  it("handles no listing", () => expect(verdictLine(null, null)).toBe("Not listed in the latest hour"));
});

describe("rhythmSentence", () => {
  it("names the best and worst windows", () => {
    expect(rhythmSentence({ best: 6 * 8 + 6, worst: 1 * 8 + 1 })).toBe(
      "Usually highest: Sun 18:00-21:00 · lowest: Tue 03:00-06:00",
    );
  });
  it("says so when there is no pattern", () => expect(rhythmSentence(null)).toBe("No clear weekly pattern yet"));
});

describe("collectingNote", () => {
  it("says since when and what each result needs", () => {
    expect(collectingNote(new Date("2026-12-22T10:00:00Z"))).toBe(
      "Collecting since 22 Dec. Verdicts need 3 days of history; weekly patterns need 3 weeks.",
    );
  });
  it("copes with no data at all", () => {
    expect(collectingNote(null)).toBe("No data collected yet. Verdicts need 3 days of history; weekly patterns need 3 weeks.");
  });
});

describe("ageText", () => {
  const now = new Date("2026-12-22T12:00:00Z");
  it("rounds to minutes, hours and days", () => {
    expect(ageText(new Date("2026-12-22T11:50:00Z"), now)).toBe("10 min ago");
    expect(ageText(new Date("2026-12-22T09:00:00Z"), now)).toBe("3 h ago");
    expect(ageText(new Date("2026-12-19T12:00:00Z"), now)).toBe("3 days ago");
  });
  it("says just now for under a minute", () => expect(ageText(new Date("2026-12-22T11:59:40Z"), now)).toBe("just now"));
});

describe("historyText", () => {
  it("counts whole days", () => {
    expect(historyText(0)).toBe("Less than a day of history");
    expect(historyText(1 / 7)).toBe("1 day of history");
    expect(historyText(2 / 7 + 0.001)).toBe("2 days of history");
  });
});

describe("qualityColor", () => {
  it("maps WoW qualities and defaults to common white", () => {
    expect(qualityColor(0)).not.toBe(qualityColor(1));
    expect(qualityColor(null)).toBe(qualityColor(1));
    expect(qualityColor(9)).toBe(qualityColor(1));
  });
});

describe("time labels", () => {
  it("shows hours in EU server time", () => {
    // 22 Dec 2026 13:00 UTC is 14:00 in Paris (CET)
    expect(hourLabel(Date.UTC(2026, 11, 22, 13))).toBe("22 Dec 14:00");
  });
  it("shows a calendar day without a time", () => expect(dayLabel("2026-12-22")).toBe("22 Dec"));
});

describe("coverageText", () => {
  const now = Date.UTC(2026, 11, 22, 16, 30);
  const h = (hour: number) => Date.UTC(2026, 11, 22, hour);
  it("describes a single hour of data", () => {
    expect(coverageText([{ t: h(16), has: true }], now)).toBe("22 Dec 17:00 to now, 1 hour of data");
  });
  it("uses first and last recorded hours, ignoring empty ones", () => {
    const pts = [
      { t: h(10), has: false },
      { t: h(12), has: true },
      { t: h(13), has: false },
      { t: h(15), has: true },
      { t: h(16), has: false },
    ];
    expect(coverageText(pts, now)).toBe("22 Dec 13:00 to 22 Dec 16:00, 4 hours of data");
  });
  it("switches to days for long spans", () => {
    const pts = [{ t: h(0) - 4 * 86_400_000, has: true }, { t: h(16), has: true }];
    expect(coverageText(pts, now)).toBe("18 Dec 01:00 to now, 4 days of data");
  });
  it("says so when nothing is recorded", () => expect(coverageText([{ t: h(1), has: false }], now)).toBe("No listings recorded yet"));
});

describe("chartSummary", () => {
  it("states latest value and range", () => {
    expect(chartSummary([null, 100, 20000, null, 5000], "Listed at")).toBe(
      "Latest listed at 50s; range 1s to 2g over 3 recorded points.",
    );
  });
  it("copes with no data", () => expect(chartSummary([null], "Listed at")).toBe("No prices recorded."));
});

describe("chartSummary grammar", () => {
  it("uses the singular for one point", () => expect(chartSummary([100], "Typical")).toBe("Latest typical 1s; range 1s to 1s over 1 recorded point."));
});
