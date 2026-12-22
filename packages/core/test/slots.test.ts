import { describe, expect, it } from "vitest";
import { blockLabel, blockOf, slotOf } from "../src/slots.js";

describe("slotOf", () => {
  it("buckets UTC hours into Paris weekly slots, Monday 00:00 local = 0", () => {
    expect(slotOf(new Date("2026-12-21T00:00:00Z"))).toBe(1); // Monday 01:00 CET
    expect(slotOf(new Date("2026-12-20T23:00:00Z"))).toBe(0); // Monday 00:00 CET
    expect(slotOf(new Date("2026-07-06T00:00:00Z"))).toBe(2); // Monday 02:00 CEST
  });

  it("handles DST transitions", () => {
    expect(slotOf(new Date("2026-03-29T01:00:00Z"))).toBe(6 * 24 + 3); // 03:00 CEST Sunday
    expect(slotOf(new Date("2026-10-25T00:00:00Z"))).toBe(6 * 24 + 2); // first 02:00
    expect(slotOf(new Date("2026-10-25T01:00:00Z"))).toBe(6 * 24 + 2); // second 02:00
  });

  it("honours an explicit time zone", () => {
    expect(slotOf(new Date("2026-12-21T00:00:00Z"), "UTC")).toBe(0);
  });
});

describe("blocks", () => {
  it("groups slots into 3-hour blocks", () => {
    expect(blockOf(0)).toBe(0);
    expect(blockOf(2)).toBe(0);
    expect(blockOf(3)).toBe(1);
    expect(blockOf(167)).toBe(55);
  });

  it("labels blocks with day and hours", () => {
    expect(blockLabel(0)).toEqual({ day: "Mon", startHour: 0, endHour: 3 });
    expect(blockLabel(55)).toEqual({ day: "Sun", startHour: 21, endHour: 24 });
  });
});
