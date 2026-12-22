export const MAX_IDS = 200;
const MAX_INT4 = 2147483647;

/** Parses a comma-separated id list: positive int4 values only, de-duplicated, at most MAX_IDS. */
export function parseIds(raw: string | null): number[] {
  const ids = new Set<number>();
  for (const part of (raw ?? "").split(",")) {
    const s = part.trim();
    if (!/^\d+$/.test(s)) continue;
    const n = Number(s);
    if (n > 0 && n <= MAX_INT4) ids.add(n);
    if (ids.size === MAX_IDS) break;
  }
  return [...ids];
}

/** A single item id from a URL segment: positive int4 digits only, otherwise null. */
export function parseItemId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n > 0 && n <= MAX_INT4 ? n : null;
}
