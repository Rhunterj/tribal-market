import { CONFIG, type SaleSignal } from "@tribal-market/core";
import { formatMoney, formatQty } from "./format";

export type Tag = { tone: "good" | "warn" | "muted"; text: string; title: string };

/** How an item's sale signal is worded, or null. The counts are lower bounds. */
export function saleTag(signal: SaleSignal): Tag | null {
  if (!signal) return null;
  const window = `in the last ${CONFIG.salesWindowDays} days`;
  return signal.kind === "sells"
    ? { tone: "good", text: "Sells", title: `At least ${formatQty(signal.soldUnits)} sold ${window}, about ${formatMoney(signal.avgPrice)} each` }
    : { tone: "warn", text: "Rarely sells", title: `${formatQty(signal.ranOut)} listed units ran out, probably unsold, ${window}` };
}
