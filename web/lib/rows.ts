import { nowVerdict, type NowVerdict } from "@wowah/core";
import type { ItemSummary } from "@wowah/core/db";

/** JSON-safe item row with its "now" verdict, as the home page and /api/items hand it to the browser. */
export type ItemRow = {
  id: number;
  name: string | null;
  quality: number | null;
  latestMarket: number | null;
  latestLow: number | null;
  latestQty: number | null;
  latestAt: string | null;
  verdict: NowVerdict;
  pct: number | null;
};

export function toRow(item: ItemSummary, hoursObserved14d: number): ItemRow {
  const { verdict, pct } = nowVerdict({ ...item, hoursObserved14d });
  return {
    id: item.id,
    name: item.name,
    quality: item.quality,
    latestMarket: item.latestMarket,
    latestLow: item.latestLow,
    latestQty: item.latestQty,
    latestAt: item.latestAt?.toISOString() ?? null,
    verdict,
    pct,
  };
}
