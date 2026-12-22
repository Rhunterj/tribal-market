import { describe, expect, it } from "vitest";
import { addToWatchlist, parseWatchlist, removeFromWatchlist, WATCHLIST_KEY } from "./watchlist";

describe("watchlist", () => {
  it("uses the agreed storage key", () => expect(WATCHLIST_KEY).toBe("wowah.watchlist"));

  it("parses a saved list", () => expect(parseWatchlist("[1,2,3]")).toEqual([1, 2, 3]));
  it.each([[null], [""], ["not json"], ['{"a":1}'], ["null"]])("treats %s as empty", (raw) => expect(parseWatchlist(raw)).toEqual([]));
  it("drops values that are not valid item ids and duplicates", () =>
    expect(parseWatchlist('[1,"2",-3,1.5,0,2147483648,1,7]')).toEqual([1, 7]));

  it("adds an id once, at the end", () => {
    expect(addToWatchlist([1, 2], 3)).toEqual([1, 2, 3]);
    expect(addToWatchlist([1, 2], 2)).toEqual([1, 2]);
  });
  it("removes an id", () => expect(removeFromWatchlist([1, 2, 3], 2)).toEqual([1, 3]));
});
