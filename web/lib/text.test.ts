import { describe, expect, it } from "vitest";
import { ageText, collectingNote, dayLabel, hourLabel, historyText, itemName, qualityColor, rhythmSentence, VERDICT_BADGE, verdictLine } from "./text";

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
