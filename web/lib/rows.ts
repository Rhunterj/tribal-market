import { nowVerdict, type NowVerdict } from "@tribal-market/core";
import type { HouseInfo, ItemSummary } from "@tribal-market/core/db";
import type { MoverText } from "./mover";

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
  /** Only on the movers list: how long the move has held and what sold since. */
  note?: MoverText;
};

/** The item's verdict judged against the hour the house's state was refreshed to and the listed-hours window (staleness: the age of that hour), at request time `now`. */
export function toRow(item: ItemSummary, house: Pick<HouseInfo, "dataHour" | "stateHour" | "hoursObserved14d">, now: Date): ItemRow {
  const { verdict, pct } = nowVerdict({ ...item, hoursObserved14d: house.hoursObserved14d, dataHour: house.dataHour, listedAnchor: house.stateHour, now });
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
