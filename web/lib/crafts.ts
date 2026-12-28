import { blockLabel, type Craft, type CraftReason, type Timing } from "@tribal-market/core";
import { formatMoney } from "./format";
import { parseIds } from "./ids";
import { saleTag, type Tag } from "./sale";
import { itemName } from "./text";
import { thinLabel } from "./thin";

const MAX_PROFESSION_IDS = 20;

const hh = (h: number) => String(h).padStart(2, "0");

/** "Sun 18-21" for a time block, or why there is none. */
export function timingText(t: Timing): string {
  if ("missing" in t) return t.missing === "history" ? "Not enough history" : t.missing === "vendor" ? "—" : "No clear pattern";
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

/** The crafts of each selected profession, in selected order; crafts keep the order received. Unknown ids are skipped. */
export function groupByProfession<P extends { id: number }>(crafts: Craft[], professions: P[], selectedIds: number[]): { profession: P; crafts: Craft[] }[] {
  return selectedIds.flatMap((id) => {
    const profession = professions.find((p) => p.id === id);
    return profession ? [{ profession, crafts: crafts.filter((c) => c.professionId === id) }] : [];
  });
}

/** All crafts, or with onlyKnown just those whose crafted item is in `known`. */
export const visibleCrafts = (crafts: Craft[], known: Set<number>, onlyKnown: boolean): Craft[] => (onlyKnown ? crafts.filter((c) => known.has(c.productId)) : crafts);

/** "5g 30s", "-12s"; empty when there is no profit. */
export const profitText = (c: Craft): string => (c.profit === null ? "" : formatMoney(c.profit));

type Note = { text: string; title: string };

export const LISTING_NOTE = 'Profit uses listing prices, not sales. "Sells" means confirmed purchases were seen; gear, thin markets and unusual prices are marked.';

/** The tag beside a gear recipe's name, or null. */
export const gearTag = (c: Craft): Note | null => (c.gear ? { text: "Asking price", title: "Gear is listed at prices that often do not sell" } : null);

/** The tag beside a thinly listed product's name, or null. Gear has its own tag already. */
export const thinTag = (c: Craft): Note | null => (c.gear ? null : thinLabel(c.productQty));

/** The one tag beside a recipe's name: Rarely sells, else Sells, else gear, else thin market. */
export function craftTag(c: Craft): Tag | null {
  const listing = gearTag(c) ?? thinTag(c);
  return saleTag(c.sale) ?? (listing && { tone: "muted", ...listing });
}

/** The note on a sale value capped at the typical price, or null. */
export const salePriceNote = (c: Craft): Note | null => (c.salePrice === "typical" ? { text: "14-day typical", title: "The current lowest listing is above this item's usual price" } : null);
