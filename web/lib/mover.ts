import type { MoverNote } from "@tribal-market/core/db";
import { formatMoney, formatQty } from "./format";
import type { Tag } from "./sale";

/** JSON-safe wording of one mover's note: how long the price has held, and what sold since (null when that cannot be told). */
export type MoverText = { held: string; sale: Tag | null };

const SEEN = "Only purchases of part of a stack are seen, so the real number is higher.";

export function heldText(hours: number): string {
  if (hours < 1) return "New this hour";
  if (hours < 48) return `Held ${hours} ${hours === 1 ? "hour" : "hours"}`;
  return `Held ${Math.floor(hours / 24)} days`;
}

export function moverText(note: MoverNote): MoverText {
  const held = heldText(note.heldHours);
  const s = note.sales;
  if (!s) return { held, sale: null };
  if (s.units === 0 || s.avgPrice === null) {
    return { held, sale: { tone: "muted", text: "no sales seen yet", title: `No confirmed purchase since the day this price appeared. ${SEEN}` } };
  }
  const sold = `${formatQty(s.units)}+ sold`;
  return s.atMovedPrice
    ? { held, sale: { tone: "good", text: `${sold} at about ${formatMoney(s.avgPrice)}`, title: `Confirmed purchases since the day this price appeared, near the new price. ${SEEN}` } }
    : { held, sale: { tone: "warn", text: `${sold}, but at about ${formatMoney(s.avgPrice)}`, title: `Confirmed purchases since the day this price appeared were mostly at the old price. ${SEEN}` } };
}
