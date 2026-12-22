/**
 * Search text as typed, made comparable with Blizzard's item names: trimmed, and with the typographic apostrophes that
 * phones and some keyboards insert (’ ‘ ʼ ` ´) turned into the plain ' the names use. Same length as the trimmed input.
 */
export function normalizeSearch(q: string): string {
  return q.trim().replace(/[\u2019\u2018\u02BC\u0060\u00B4]/g, "'");
}
