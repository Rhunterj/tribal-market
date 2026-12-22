import { normalizeSearch } from "@tribal-market/core";

/** Suggestions start at the third character: one or two letters match too much of the item list to be useful. */
export const MIN_SEARCH_CHARS = 3;

export function isSearchable(q: string): boolean {
  return q.trim().length >= MIN_SEARCH_CHARS;
}

export type NamePart = { text: string; match: boolean };

/** Splits `name` into the pieces that match `term` (case-insensitive, every occurrence) and the pieces between them. */
export function highlightParts(name: string, term: string): NamePart[] {
  const needle = normalizeSearch(term).toLowerCase();
  if (needle === "") return [{ text: name, match: false }];
  const haystack = name.toLowerCase();
  // Lower-casing can change a string's length in a few scripts; then offsets would not line up, so leave the name unmarked.
  if (haystack.length !== name.length) return [{ text: name, match: false }];
  const parts: NamePart[] = [];
  let from = 0;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, from)) {
    if (at > from) parts.push({ text: name.slice(from, at), match: false });
    parts.push({ text: name.slice(at, at + needle.length), match: true });
    from = at + needle.length;
  }
  if (from < name.length) parts.push({ text: name.slice(from), match: false });
  return parts.length > 0 ? parts : [{ text: name, match: false }];
}
