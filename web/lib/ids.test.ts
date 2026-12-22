import { describe, expect, it } from "vitest";
import { MAX_IDS, parseIds, parseItemId } from "./ids";

describe("parseIds", () => {
  it("parses valid ids", () => expect(parseIds("1, 2,3")).toEqual([1, 2, 3]));
  it("ignores non-numeric, zero, negative and fractional values", () => expect(parseIds("a,0,-5,1.5,7,,x9")).toEqual([7]));
  it("ignores values outside int4", () => expect(parseIds("99999999999,2147483648,2147483647")).toEqual([2147483647]));
  it("removes duplicates", () => expect(parseIds("5,5,6,5")).toEqual([5, 6]));
  it("caps at 200 after de-duplication", () => {
    const raw = ["1,1,1", ...Array.from({ length: 300 }, (_, i) => i + 2)].join(",");
    const ids = parseIds(raw);
    expect(ids).toHaveLength(MAX_IDS);
    expect(ids.slice(0, 3)).toEqual([1, 2, 3]);
  });
  it("handles null", () => expect(parseIds(null)).toEqual([]));
});

describe("parseItemId", () => {
  it("accepts a positive int4", () => expect(parseItemId("13468")).toBe(13468));
  it.each([["abc"], ["12abc"], ["-5"], ["0"], ["1.5"], [""], ["2147483648"], ["99999999999999999999"]])("rejects %s", (raw) =>
    expect(parseItemId(raw)).toBeNull(),
  );
});
