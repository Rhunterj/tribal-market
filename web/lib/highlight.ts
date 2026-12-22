import { searchTokens } from "@tribal-market/core";

/** Suggestions start at the third character: one or two letters match too much of the item list to be useful. */
export const MIN_SEARCH_CHARS = 3;

export function isSearchable(q: string): boolean {
  return q.trim().length >= MIN_SEARCH_CHARS;
}

export type NamePart = { text: string; match: boolean };

/**
 * Splits `name` into the pieces matched by the words of `term` and the pieces between them. Matching follows the search:
 * case-insensitive, every occurrence of every word, and apostrophes in the name are looked through ("wizards" marks "Wizard's").
 */
export function highlightParts(name: string, term: string): NamePart[] {
  const whole: NamePart[] = [{ text: name, match: false }];
  const tokens = searchTokens(term);
  if (tokens.length === 0) return whole;

  // The name without apostrophes, remembering where each kept character sits in the original.
  const kept: number[] = [];
  let plain = "";
  for (let i = 0; i < name.length; i++) {
    if (name[i] === "'") continue;
    const lower = name[i]!.toLowerCase();
    if (lower.length !== 1) return whole; // offsets would not line up; leave the name unmarked
    plain += lower;
    kept.push(i);
  }

  const marked = new Array<boolean>(name.length).fill(false);
  for (const token of tokens) {
    for (let at = plain.indexOf(token); at !== -1; at = plain.indexOf(token, at + token.length)) {
      const from = kept[at]!;
      const to = kept[at + token.length - 1]!;
      for (let i = from; i <= to; i++) marked[i] = true;
    }
  }

  const parts: NamePart[] = [];
  for (let i = 0; i < name.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.match === marked[i]) last.text += name[i];
    else parts.push({ text: name[i]!, match: marked[i]! });
  }
  return parts.length > 0 ? parts : whole;
}
