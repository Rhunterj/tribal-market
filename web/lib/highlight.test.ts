import { describe, expect, it } from "vitest";
import { highlightParts, MIN_SEARCH_CHARS, isSearchable } from "./highlight";

describe("highlightParts", () => {
  it("splits a name around the matched characters, ignoring case and keeping the name's own casing", () => {
    expect(highlightParts("Black Lotus", "lot")).toEqual([
      { text: "Black ", match: false },
      { text: "Lot", match: true },
      { text: "us", match: false },
    ]);
  });

  it("marks every occurrence", () => {
    expect(highlightParts("Arrow of arrows", "arr")).toEqual([
      { text: "Arr", match: true },
      { text: "ow of ", match: false },
      { text: "arr", match: true },
      { text: "ows", match: false },
    ]);
  });

  it("handles a match at the start, at the end, and the whole name", () => {
    expect(highlightParts("Linen Cloth", "lin")).toEqual([{ text: "Lin", match: true }, { text: "en Cloth", match: false }]);
    expect(highlightParts("Linen Cloth", "oth")).toEqual([{ text: "Linen Cl", match: false }, { text: "oth", match: true }]);
    expect(highlightParts("Ore", "ORE")).toEqual([{ text: "Ore", match: true }]);
  });

  it("returns the name unmarked when the term is blank or absent, and treats regex characters literally", () => {
    expect(highlightParts("Black Lotus", "  ")).toEqual([{ text: "Black Lotus", match: false }]);
    expect(highlightParts("Black Lotus", "xyz")).toEqual([{ text: "Black Lotus", match: false }]);
    expect(highlightParts("Holy_Water 100%", "0%")).toEqual([{ text: "Holy_Water 10", match: false }, { text: "0%", match: true }]);
    expect(highlightParts("A.B", ".")).toEqual([{ text: "A", match: false }, { text: ".", match: true }, { text: "B", match: false }]);
  });
});

describe("highlightParts with apostrophes", () => {
  it("highlights a plain apostrophe in the name when a typographic one was typed", () => {
    expect(highlightParts("Wizard's Belt", "wizard\u2019s")).toEqual([
      { text: "Wizard", match: true },
      { text: "'s Belt", match: false },
    ]);
  });

  it("highlights each typed word, and looks through an apostrophe in the name", () => {
    expect(highlightParts("Wizard Oil", "Wizard's oil")).toEqual([
      { text: "Wizard", match: true },
      { text: " ", match: false },
      { text: "Oil", match: true },
    ]);
    expect(highlightParts("Lesser Wizard's Robe", "wizards robe")).toEqual([
      { text: "Lesser ", match: false },
      { text: "Wizard's", match: true },
      { text: " ", match: false },
      { text: "Robe", match: true },
    ]);
  });

  it("merges overlapping matches", () => {
    expect(highlightParts("Arrow", "arr rro")).toEqual([{ text: "Arro", match: true }, { text: "w", match: false }]);
  });
});

describe("isSearchable", () => {
  it("starts at the third character, not counting surrounding spaces", () => {
    expect(MIN_SEARCH_CHARS).toBe(3);
    expect(isSearchable("lo")).toBe(false);
    expect(isSearchable("  lo  ")).toBe(false);
    expect(isSearchable("lot")).toBe(true);
    expect(isSearchable(" lot ")).toBe(true);
  });
});
