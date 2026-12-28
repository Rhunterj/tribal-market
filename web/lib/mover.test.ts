import { describe, expect, it } from "vitest";
import { heldText, moverText } from "./mover";

const note = (heldHours: number, sales: { units: number; avgPrice: number | null; atMovedPrice: boolean } | null) => ({ since: new Date(0), heldHours, sales });

describe("heldText", () => {
  it("words hours and days", () => {
    expect(heldText(0)).toBe("New this hour");
    expect(heldText(1)).toBe("Held 1 hour");
    expect(heldText(47)).toBe("Held 47 hours");
    expect(heldText(48)).toBe("Held 2 days");
    expect(heldText(95)).toBe("Held 3 days");
  });
});

describe("moverText", () => {
  it("says nothing about sales when they cannot be told", () => {
    expect(moverText(note(3, null))).toEqual({ held: "Held 3 hours", sale: null });
  });
  it("says no sales were seen", () => {
    expect(moverText(note(0, { units: 0, avgPrice: null, atMovedPrice: false })).sale).toMatchObject({ tone: "muted", text: "no sales seen yet" });
  });
  it("is good news when buyers pay the new price", () => {
    expect(moverText(note(30, { units: 1200, avgPrice: 2295, atMovedPrice: true })).sale).toMatchObject({ tone: "good", text: "1,200+ sold at about 22s 95c" });
  });
  it("warns when the sales were at the old price", () => {
    expect(moverText(note(30, { units: 10, avgPrice: 310, atMovedPrice: false })).sale).toMatchObject({ tone: "warn", text: "10+ sold, but at about 3s 10c" });
  });
});
