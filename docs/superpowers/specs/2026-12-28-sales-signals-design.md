# Sales signals — design

Date: 2026-12-28. Status: approved in conversation ("Build it").

## Why

The site prices everything from auction *listings*. Blizzard publishes no sales. A one-hour measurement on
2026-12-28 (14:14 → 15:14 UTC, 307,566 listings) showed what can and cannot be inferred from comparing two
snapshots listing by listing (every listing, stackable or not, has a stable `id`, a `quantity` and a
`time_left` band):

- A stackable listing that keeps its id while its quantity drops was partly bought. A seller can only cancel a
  whole listing, so this is a **certain sale**: 483 listings, 44,176 units, 4,071g in that hour.
- A listing that vanishes is a sale, a cancellation or an expiry. About 19% of all listings vanished in the
  hour and 95% of the early ones belonged to an item that was re-listed in the same hour: cancel-and-repost
  dominates. **A vanished listing is never counted as a sale.**
- A listing that vanishes from the SHORT or MEDIUM band probably ran out; one that vanishes from LONG or
  VERY_LONG cannot have expired within an hour, so it *left early* (sold or cancelled).

## Goals

- Record, per item and day: units certainly sold and their value; units that left early; units that ran out.
- Show on the site which items are proven to sell ("at least N sold") and which are dead stock (listings
  run out and none leave early).

## Non-goals and anti-goals

- No estimate of total sales. "At least N" is a lower bound and is worded as one everywhere.
- No sale claim for non-stackable items (gear, recipes): they have no certain signal.
- The Crafts sale value keeps using listing prices (current lowest, capped at the 14-day typical price). The
  sold price is shown, not substituted.
- The hourly price collection must never fail or slow materially because of this stage.

## Approaches considered

1. **Count vanished near-lowest listings as probable sales.** Rejected by the measurement (cancel-and-repost).
2. **Certain partial sales plus an expiry signal (chosen).** Small, honest, and already explains the cases that
   prompted this (Spinefin Halibut sells at ~41s; low-level crafted gear only runs out).
3. **Track the player's own sales from the mailbox in the addon.** Exact but covers one seller. Not built.

## Storage

- `listing_live (house_id, id bigint, item_id, unit_price bigint, quantity, band smallint, commodity boolean,
  PRIMARY KEY (house_id, id))` — the listings as of the last synced snapshot. Bands: 0 SHORT, 1 MEDIUM, 2 LONG,
  3 VERY_LONG. Listings without a buyout or unit price are not tracked.
- `listing_mark (house_id, commodity boolean, snapshot_at timestamptz, PRIMARY KEY (house_id, commodity))` —
  which snapshot `listing_live` reflects, per kind.
- `sale_daily (item_id, house_id, day date, sold_units int, sold_value bigint, left_early int, ran_out int,
  PRIMARY KEY (item_id, house_id, day))` — UTC day of the newer snapshot. Pruned after
  `CONFIG.salesRetentionDays` (90).

## Collector stage

Runs after prices are written and state is refreshed, before the recipe and name stages, in its own
try/catch; a failure is logged and ignored. Per kind (items, commodities) whose snapshot is new this run:

1. Diff the new listings against `listing_live` for that kind.
2. If the previous mark exists and is at most `CONFIG.salesMaxGapMinutes` (90) older than the new snapshot,
   record events into `sale_daily`: quantity decrease on a surviving stackable listing → `sold_units`,
   `sold_value` (decrease × the listing's unit price); vanished from band 2/3 → `left_early` (units);
   vanished from band 0/1 → `ran_out` (units). Otherwise (first sync, or a gap) record nothing.
   Nothing is recorded either when the new snapshot holds under half the listings of the last one (a
   truncated snapshot). The diff runs inside the database (the new listings go into a temporary table), so no
   listings are read back; the stage has a 60-second deadline.
3. Apply the diff to `listing_live` (delete vanished, insert new, update changed quantity/band) and set the
   mark — in one transaction with step 2, so a crash never double-counts.

## Read side and site

Over the last `CONFIG.salesWindowDays` (7) days per item: `soldUnits`, `soldValue`, `leftEarly`, `ranOut`.

- **Proven**: `soldUnits > 0`. Shown as "Sells" with "At least N sold in the last 7 days, about X each".
- **Dead stock**: `soldUnits = 0`, `leftEarly + ranOut ≥ CONFIG.deadStockMinUnits` (10) and
  `leftEarly ≤ CONFIG.deadStockEarlyShare` (10%) of that total, and listings ran out on at least
  `CONFIG.deadStockMinDays` (2) separate days, so one expired stack does not mark an item. Shown as "Rarely
  sells" with "N listed units ran out, probably unsold, in the last 7 days" (a listing bought whole in its
  last hours looks the same as one that expired).
- Crafts page: one tag per recipe, priority Rarely sells > Sells > Asking price (gear) > Thin market. Sort
  tiers: has a profit and not dead and (proven, or neither gear nor thin); then other recipes with a profit;
  then recipes without one.
- Item page: one line with the same wording.
- The site tolerates the new tables being absent (deploy lands before the collector creates them).

## Left to the builder

Chunking of bulk writes, exact SQL, helper names, CSS reuse.
