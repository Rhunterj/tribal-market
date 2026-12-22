import { MAX_IDS } from "./ids";

export const WATCHLIST_KEY = "tribal-market.watchlist";
const MAX_INT4 = 2147483647;

/** Reads the saved list defensively: anything that is not a JSON array of positive int4 ids is dropped. */
export function parseWatchlist(raw: string | null): number[] {
  let value: unknown;
  try {
    value = JSON.parse(raw ?? "");
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const ids = new Set<number>();
  for (const v of value) if (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= MAX_INT4) ids.add(v);
  return [...ids].slice(0, MAX_IDS);
}

export const addToWatchlist = (ids: number[], id: number): number[] => (ids.includes(id) ? ids : [...ids, id]);
export const removeFromWatchlist = (ids: number[], id: number): number[] => ids.filter((x) => x !== id);

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

/** The browser's localStorage, or null when it is unavailable or blocked (accessing it can itself throw). */
function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Saved watchlist; an empty list when storage is missing, blocked or unreadable. */
export function readWatchlist(storage: Storage | null = browserStorage()): number[] {
  try {
    return parseWatchlist(storage?.getItem(WATCHLIST_KEY) ?? null);
  } catch {
    return [];
  }
}

/** Saves the watchlist; false (never a throw) when storage is missing, blocked or full. */
export function writeWatchlist(ids: number[], storage: Storage | null = browserStorage()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(WATCHLIST_KEY, JSON.stringify(ids));
    return true;
  } catch {
    return false;
  }
}
