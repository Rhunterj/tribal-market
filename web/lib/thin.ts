import { CONFIG, isThin, type NowVerdict } from "@tribal-market/core";

/** The "Thin market" tag for a listed quantity, or null when the market is deep enough or the quantity unknown. */
export function thinLabel(qty: number | null | undefined): { text: string; title: string } | null {
  return isThin(qty) ? { text: "Thin market", title: `Only ${qty} listed: the price is one or two sellers' asking price` } : null;
}

/** thinLabel for an item row or page: only an item listed now has a market to call thin (a stale house cannot tell). */
export function listedThinLabel(item: { verdict: NowVerdict; latestQty: number | null }): { text: string; title: string } | null {
  return item.verdict === "unlisted" || item.verdict === "stale" ? null : thinLabel(item.latestQty);
}

/** The item page's "collecting since" note. A thin market with weeks of history is not waiting for more of it. */
export function showCollectingNote(item: { verdict: NowVerdict; latestQty: number | null }, weeksOfData: number): boolean {
  return weeksOfData < CONFIG.rhythmMinWeeks || (item.verdict === "insufficient" && !isThin(item.latestQty));
}
