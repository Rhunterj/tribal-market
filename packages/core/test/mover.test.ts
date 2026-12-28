import { describe, expect, it } from "vitest";
import { atMovedPrice, moveHeld } from "../src/mover.js";

const HOUR = 3600_000;
const series = (prices: (number | null)[]) => prices.map((market, i) => ({ t: i * HOUR, market }));

describe("atMovedPrice", () => {
  it("splits at the geometric midpoint, on the side the price moved to", () => {
    expect(atMovedPrice(900, 300, 2300)).toBe(true); // midpoint about 831
    expect(atMovedPrice(800, 300, 2300)).toBe(false);
    expect(atMovedPrice(800, 2300, 300)).toBe(true); // a drop: low prices are the moved ones
    expect(atMovedPrice(900, 2300, 300)).toBe(false);
  });
});

describe("moveHeld", () => {
  it("is zero hours for a move that is new this hour", () => {
    expect(moveHeld(series([300, 300, 2300]), 300, 2300)).toEqual({ since: 2 * HOUR, hours: 0 });
  });
  it("counts back to the first hour at the moved price", () => {
    expect(moveHeld(series([300, 2200, 2400, 2300, 2300]), 300, 2300)).toEqual({ since: HOUR, hours: 3 });
  });
  it("ends at an hour back at the norm, however long before that it was high", () => {
    expect(moveHeld(series([2300, 2300, 310, 2300, 2300]), 300, 2300)).toEqual({ since: 3 * HOUR, hours: 1 });
  });
  it("lets hours without a price neither end nor start the run", () => {
    expect(moveHeld(series([300, null, 2300, null, 2300, null]), 300, 2300)).toEqual({ since: 2 * HOUR, hours: 2 });
  });
  it("works for a drop", () => {
    expect(moveHeld(series([2300, 2300, 400, 300]), 2300, 300)).toEqual({ since: 2 * HOUR, hours: 1 });
  });
  it("is null without a priced hour or when the newest hour is not at the moved price", () => {
    expect(moveHeld(series([null, null]), 300, 2300)).toBeNull();
    expect(moveHeld([], 300, 2300)).toBeNull();
    expect(moveHeld(series([2300, 300]), 300, 2300)).toBeNull();
  });
});
