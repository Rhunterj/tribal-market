import { CONFIG } from "./config.js";

/** What the sale counts of one item add up to over the sales window. */
export type SaleStats = { soldUnits: number; soldValue: number; leftEarly: number; ranOut: number; /** Days on which any listing ran out. */ ranOutDays: number };

export type SaleSignal =
  | { kind: "sells"; soldUnits: number; avgPrice: number } // copper per unit
  | { kind: "dead"; ranOut: number }
  | null;

/** Proven seller (any certain sale), dead stock (listings run out and hardly any leave early), or nothing to say. */
export function saleSignal(stats: SaleStats | null | undefined): SaleSignal {
  if (!stats) return null;
  const { soldUnits, soldValue, leftEarly, ranOut, ranOutDays } = stats;
  if (soldUnits > 0) return { kind: "sells", soldUnits, avgPrice: Math.floor(soldValue / soldUnits) };
  const total = leftEarly + ranOut;
  // Several days, so that one seller's single expired stack does not mark an item.
  return total >= CONFIG.deadStockMinUnits && ranOutDays >= CONFIG.deadStockMinDays && leftEarly <= CONFIG.deadStockEarlyShare * total ? { kind: "dead", ranOut } : null;
}
