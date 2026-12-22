import { describe, expect, it } from "vitest";
import { addToWatchlist, parseWatchlist, readWatchlist, removeFromWatchlist, WATCHLIST_KEY, writeWatchlist } from "./watchlist";

describe("watchlist", () => {
  it("uses the agreed storage key", () => expect(WATCHLIST_KEY).toBe("tribal-market.watchlist"));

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

describe("storage guards", () => {
  const memory = (initial: string | null = null) => {
    let value = initial;
    return { getItem: () => value, setItem: (_k: string, v: string) => void (value = v) };
  };
  const throwing = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("quota");
    },
  };

  it("reads the saved list from storage", () => expect(readWatchlist(memory("[4,5]"))).toEqual([4, 5]));
  it("falls back to empty when reading throws", () => expect(readWatchlist(throwing)).toEqual([]));
  it("falls back to empty when there is no storage", () => expect(readWatchlist(null)).toEqual([]));
  it("writes the list as JSON and reports success", () => {
    const s = memory();
    expect(writeWatchlist([1, 2], s)).toBe(true);
    expect(readWatchlist(s)).toEqual([1, 2]);
  });
  it("reports failure instead of throwing when writing fails", () => {
    expect(writeWatchlist([1], throwing)).toBe(false);
    expect(writeWatchlist([1], null)).toBe(false);
  });
});
