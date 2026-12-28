import { describe, expect, it } from "vitest";
import { saleTag } from "./sale";

describe("saleTag", () => {
  it("words a proven seller", () => {
    expect(saleTag({ kind: "sells", soldUnits: 3, avgPrice: 12345 })).toEqual({ tone: "good", text: "Sells", title: "At least 3 sold in the last 7 days, about 1g 23s each" });
  });
  it("words dead stock", () => {
    expect(saleTag({ kind: "dead", ranOut: 1500 })).toEqual({ tone: "warn", text: "Rarely sells", title: "1,500 listed units ran out, probably unsold, in the last 7 days" });
  });
  it("is null without a signal", () => expect(saleTag(null)).toBeNull());
});
