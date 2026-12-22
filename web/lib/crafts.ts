import { blockLabel, type CraftReason, type Timing } from "@tribal-market/core";
import { parseIds } from "./ids";
import { itemName } from "./text";

const MAX_PROFESSION_IDS = 20;

const hh = (h: number) => String(h).padStart(2, "0");

/** "Sun 18-21" for a time block, or why there is none. */
export function timingText(t: Timing): string {
  if ("missing" in t) return t.missing === "history" ? "Not enough history" : "No clear pattern";
  const { day, startHour, endHour } = blockLabel(t.block);
  return `${day} ${hh(startHour)}-${hh(endHour)}`;
}

export function reasonText(r: CraftReason): string {
  switch (r.kind) {
    case "stale":
      return "Data is too old";
    case "product-unlisted":
      return "Product not listed";
    case "no-price":
      return `No price for ${itemName({ id: r.itemId, name: r.name })}`;
  }
}

/** Profession ids from a comma-separated query value: positive int4 values only, at most 20. */
export const parseProfessionIds = (raw: string | null): number[] => parseIds(raw).slice(0, MAX_PROFESSION_IDS);
