export const PROFESSIONS_KEY = "tribal-market.professions";
export const KNOWN_KEY = "tribal-market.known";

const MAX_INT4 = 2147483647;
const MAX_KNOWN = 5000;
const MAX_PROFESSIONS = 20;

/** Known crafted item ids per source: a lower-cased profession name from an imported code, or "manual". */
export type Known = Record<string, number[]>;

const isItemId = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= MAX_INT4;

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

/** The browser's localStorage, or null when it is unavailable or blocked (accessing it can itself throw). */
function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readJson(key: string, storage: Storage | null): unknown {
  try {
    return JSON.parse(storage?.getItem(key) ?? "");
  } catch {
    return undefined;
  }
}

function writeJson(key: string, value: unknown, storage: Storage | null): boolean {
  try {
    if (!storage) return false;
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Saved profession ids; empty when storage is missing, blocked or unreadable. */
export function readProfessions(storage: Storage | null = browserStorage()): number[] {
  const value = readJson(PROFESSIONS_KEY, storage);
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isItemId))].slice(0, MAX_PROFESSIONS);
}

export const writeProfessions = (ids: number[], storage: Storage | null = browserStorage()): boolean => writeJson(PROFESSIONS_KEY, ids, storage);

/** Saved known crafts; anything of the wrong shape is dropped and at most 5,000 ids are kept. */
export function readKnown(storage: Storage | null = browserStorage()): Known {
  const value = readJson(KNOWN_KEY, storage);
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const entries: [string, number[]][] = [];
  let left = MAX_KNOWN;
  for (const [source, list] of Object.entries(value)) {
    if (!Array.isArray(list) || left <= 0) continue;
    const ids = [...new Set(list.filter(isItemId))].slice(0, left);
    left -= ids.length;
    entries.push([source, ids]);
  }
  return Object.fromEntries(entries);
}

export const writeKnown = (known: Known, storage: Storage | null = browserStorage()): boolean => writeJson(KNOWN_KEY, known, storage);

export const knownSet = (known: Known): Set<number> => new Set(Object.values(known).flat());

/** On adds to "manual"; off removes the id from every source. Returns a new object. */
export function toggleKnown(known: Known, id: number, on: boolean): Known {
  if (!on) return Object.fromEntries(Object.entries(known).map(([source, ids]) => [source, ids.filter((x) => x !== id)]));
  const manual = known.manual ?? [];
  return { ...known, manual: manual.includes(id) ? manual : [...manual, id] };
}

type RecipeGroup = { profession: string; itemIds: number[] };
const NOT_A_CODE = "That is not a Tribal Market recipe code.";

export function parseRecipeCode(code: string): { ok: true; groups: RecipeGroup[] } | { ok: false; error: string } {
  const text = code.trim();
  if (text === "") return { ok: false, error: "Paste a code first." };
  const groups: RecipeGroup[] = [];
  let total = 0;
  for (const part of text.split("|")) {
    const fields = part.split(";");
    if (fields.length !== 3 || fields[0]!.trim() !== "TM1") return { ok: false, error: NOT_A_CODE };
    const profession = fields[1]!.trim();
    if (profession === "") return { ok: false, error: NOT_A_CODE };
    const rawIds = fields[2]!.trim();
    const ids = new Set<number>();
    if (rawIds !== "") {
      for (const raw of rawIds.split(",")) {
        const s = raw.trim();
        if (!/^\d+$/.test(s)) return { ok: false, error: NOT_A_CODE };
        const n = Number(s);
        if (!isItemId(n)) return { ok: false, error: NOT_A_CODE };
        ids.add(n);
      }
    }
    total += ids.size;
    groups.push({ profession, itemIds: [...ids] });
  }
  if (total > MAX_KNOWN) return { ok: false, error: "That code has too many recipes." };
  return { ok: true, groups };
}

/** Each group replaces the list kept under its lower-cased profession name; other sources are untouched. */
export function applyRecipeCode(
  known: Known,
  groups: RecipeGroup[],
  professions: { id: number; name: string }[],
): { known: Known; professionIds: number[]; count: number } {
  const next = new Map(Object.entries(known));
  const professionIds: number[] = [];
  let count = 0;
  for (const group of groups) {
    const name = group.profession.toLowerCase();
    next.set(name, group.itemIds);
    count += group.itemIds.length;
    const match = professions.find((p) => p.name.toLowerCase() === name);
    if (match && !professionIds.includes(match.id)) professionIds.push(match.id);
  }
  return { known: Object.fromEntries(next), professionIds, count };
}
