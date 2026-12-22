import type { Listing } from "./types.js";

export class SnapshotShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SnapshotShapeError";
  }
}

/** More than this fraction of skipped listings means the API shape changed. */
const MAX_SKIPPED_FRACTION = 0.01;

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const INT4_MAX = 2_147_483_647;
const isPositiveInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;

/** Returns null when the row is malformed. */
function parseListing(row: unknown): Listing | null {
  if (!isObject(row) || !isObject(row.item)) return null;
  const { item, quantity, unit_price: unitPrice, buyout } = row;
  if (!Number.isInteger(item.id) || !isPositiveInt(quantity)) return null;

  // Prices end up in int4 columns: always a whole copper amount in 1..INT4_MAX.
  let price: number | null = null;
  if (unitPrice !== undefined || buyout !== undefined) {
    const raw = unitPrice !== undefined ? unitPrice : typeof buyout === "number" ? buyout / quantity : NaN;
    price = typeof raw === "number" ? Math.round(raw) : NaN;
    if (!(price >= 1 && price <= INT4_MAX)) return null;
  }

  return {
    itemId: item.id as number,
    unitPrice: price,
    quantity,
    hasVariant: item.bonus_lists !== undefined || item.modifiers !== undefined,
  };
}

/** Parses an item-auction or commodity snapshot body into listings. */
export function parseSnapshot(body: unknown): Listing[] {
  if (!isObject(body)) throw new SnapshotShapeError("snapshot body is not an object");
  const rows = body.auctions;
  if (rows === undefined) return [];
  if (!Array.isArray(rows)) throw new SnapshotShapeError("snapshot auctions is not an array");

  const listings: Listing[] = [];
  for (const row of rows) {
    const listing = parseListing(row);
    if (listing) listings.push(listing);
  }

  const skipped = rows.length - listings.length;
  if (skipped > rows.length * MAX_SKIPPED_FRACTION) {
    throw new SnapshotShapeError(`${skipped} of ${rows.length} listings were malformed`);
  }
  return listings;
}
