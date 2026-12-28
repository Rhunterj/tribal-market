/**
 * Sales signals from comparing two auction snapshots listing by listing. Only a quantity drop on a surviving
 * stackable listing is a certain sale; a vanished listing is never counted as one.
 */

/** Bands are time_left: 0 SHORT, 1 MEDIUM, 2 LONG, 3 VERY_LONG. Named apart from the price pipeline's Listing. */
export type SaleListing = { id: number; itemId: number; unitPrice: number; quantity: number; band: 0 | 1 | 2 | 3 };
export type SaleEvent = { itemId: number; soldUnits: number; soldValue: number; leftEarly: number; ranOut: number };
export type ListingDiff = { events: SaleEvent[]; removed: number[]; added: SaleListing[]; changed: SaleListing[] };

const BANDS = new Map<unknown, SaleListing["band"]>([
  ["SHORT", 0],
  ["MEDIUM", 1],
  ["LONG", 2],
  ["VERY_LONG", 3],
]);
const INT4_MAX = 2_147_483_647;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isPositiveInt = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= max;

function parseRow(row: unknown): SaleListing | null {
  if (!isObject(row) || !isObject(row.item)) return null;
  const { id, quantity } = row;
  const itemId = row.item.id;
  const band = BANDS.get(row.time_left);
  const raw = row.unit_price ?? row.buyout;
  const unitPrice = typeof raw === "number" ? Math.round(raw) : NaN;
  if (!isPositiveInt(id, Number.MAX_SAFE_INTEGER) || !isPositiveInt(itemId, INT4_MAX) || !isPositiveInt(quantity, INT4_MAX)) return null;
  if (band === undefined || !isPositiveInt(unitPrice, Number.MAX_SAFE_INTEGER)) return null;
  return { id, itemId, unitPrice, quantity, band };
}

/** The buyout listings of a raw snapshot body. Bad rows are skipped, never thrown on; the first of a repeated id wins. */
export function parseListings(body: unknown): SaleListing[] {
  if (!isObject(body) || !Array.isArray(body.auctions)) return [];
  const byId = new Map<number, SaleListing>();
  for (const row of body.auctions) {
    const listing = parseRow(row);
    if (listing && !byId.has(listing.id)) byId.set(listing.id, listing);
  }
  return [...byId.values()];
}

export function diffListings(prev: SaleListing[], next: SaleListing[], opts: { commodity: boolean }): ListingDiff {
  const events = new Map<number, SaleEvent>();
  const eventFor = (itemId: number): SaleEvent => {
    let e = events.get(itemId);
    if (!e) events.set(itemId, (e = { itemId, soldUnits: 0, soldValue: 0, leftEarly: 0, ranOut: 0 }));
    return e;
  };
  // Whatever is left in here after the pass over prev is new.
  const unseen = new Map(next.map((l) => [l.id, l]));
  const removed: number[] = [];
  const changed: SaleListing[] = [];

  for (const old of prev) {
    const now = unseen.get(old.id);
    if (!now) {
      removed.push(old.id);
      eventFor(old.itemId)[old.band >= 2 ? "leftEarly" : "ranOut"] += old.quantity;
      continue;
    }
    unseen.delete(old.id);
    if (now.quantity === old.quantity && now.band === old.band) continue;
    changed.push(now);
    if (opts.commodity && now.quantity < old.quantity) {
      const sold = old.quantity - now.quantity;
      const e = eventFor(old.itemId);
      e.soldUnits += sold;
      e.soldValue += sold * old.unitPrice;
    }
  }
  return { events: [...events.values()], removed, added: [...unseen.values()], changed };
}
