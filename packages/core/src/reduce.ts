import type { ItemPoint, Listing } from "./types.js";

const MARKET_FRACTION = 0.15;

/** Reduces listings to one price point per item; variants and listings without a buyout are ignored. */
export function reduceListings(listings: Listing[]): Map<number, ItemPoint> {
  const byItem = new Map<number, { price: number; quantity: number }[]>();
  for (const l of listings) {
    if (l.hasVariant || l.unitPrice === null) continue;
    let group = byItem.get(l.itemId);
    if (!group) byItem.set(l.itemId, (group = []));
    group.push({ price: l.unitPrice, quantity: l.quantity });
  }

  const points = new Map<number, ItemPoint>();
  for (const [itemId, group] of byItem) {
    group.sort((a, b) => a.price - b.price);
    let total = 0;
    for (const g of group) total += g.quantity;

    let remaining = Math.max(1, Math.ceil(total * MARKET_FRACTION));
    const taken = remaining;
    let cost = 0;
    for (const g of group) {
      const units = Math.min(remaining, g.quantity);
      cost += units * g.price;
      remaining -= units;
      if (remaining === 0) break;
    }

    points.set(itemId, { market: Math.round(cost / taken), low: group[0]!.price, quantity: total, auctions: group.length });
  }
  return points;
}
