import { describe, expect, it } from "vitest";
import { searchTokens } from "../src/search.js";

describe("searchTokens", () => {
  it("splits on spaces, lower-cases, drops a possessive 's and any other apostrophe", () => {
    expect(searchTokens("  Wizard's   Oil ")).toEqual(["wizard", "oil"]);
    expect(searchTokens("wizard\u2019s")).toEqual(["wizard"]);
    expect(searchTokens("Jin'do")).toEqual(["jindo"]);
    expect(searchTokens("'s ' ")).toEqual([]);
    expect(searchTokens("")).toEqual([]);
  });

  it("keeps at most six words", () => {
    expect(searchTokens("a b c d e f g h")).toHaveLength(6);
  });
});
