/**
 * Search text as typed, made comparable with Blizzard's item names: trimmed, and with the typographic apostrophes that
 * phones and some keyboards insert (’ ‘ ʼ ` ´) turned into the plain ' the names use. Same length as the trimmed input.
 */
export function normalizeSearch(q: string): string {
  return q.trim().replace(/[\u2019\u2018\u02BC\u0060\u00B4]/g, "'");
}

const MAX_TOKENS = 6;

/**
 * The words of a search, each to be found somewhere in the name with its apostrophes removed: lower-cased, a possessive
 * 's dropped ("Wizard's oil" finds "Wizard Oil"), other apostrophes removed ("jindo" and "Jin'do" are the same word).
 */
export function searchTokens(q: string): string[] {
  return normalizeSearch(q)
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/'s$/, "").replace(/'/g, ""))
    .filter((word) => word !== "")
    .slice(0, MAX_TOKENS);
}
