/**
 * Schema as one statement per entry (PGlite's parameterless `query` accepts a single statement).
 * Idempotent. `day` and array indexes in price_hourly are UTC; rhythm slots are Paris-weekly (Mon 00:00 = 0).
 * All prices are integer copper. NULL array entries are gaps, never interpolated.
 */
export const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS item (
     id int PRIMARY KEY,
     name text NOT NULL,
     quality smallint NOT NULL,
     icon text
   )`,
  `CREATE TABLE IF NOT EXISTS item_name_miss (
     id int PRIMARY KEY,
     checked_at timestamptz NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS snapshot_mark (
     house_id int NOT NULL,
     kind text NOT NULL,
     last_modified timestamptz NOT NULL,
     PRIMARY KEY (house_id, kind)
   )`,
  `CREATE TABLE IF NOT EXISTS hour_log (
     house_id int NOT NULL,
     hour timestamptz NOT NULL,
     PRIMARY KEY (house_id, hour)
   )`,
  `CREATE TABLE IF NOT EXISTS price_hourly (
     item_id int NOT NULL,
     house_id int NOT NULL,
     day date NOT NULL,
     market int[] NOT NULL,
     low int[] NOT NULL,
     qty int[] NOT NULL,
     PRIMARY KEY (item_id, house_id, day)
   )`,
  `CREATE INDEX IF NOT EXISTS price_hourly_day_idx ON price_hourly (day)`,
  `CREATE TABLE IF NOT EXISTS price_daily (
     item_id int NOT NULL,
     house_id int NOT NULL,
     day date NOT NULL,
     low int NOT NULL,
     typical int NOT NULL,
     high int NOT NULL,
     avg_qty int,
     samples smallint NOT NULL,
     PRIMARY KEY (item_id, house_id, day)
   )`,
  `CREATE TABLE IF NOT EXISTS rhythm (
     item_id int NOT NULL,
     house_id int NOT NULL,
     ratio_sum real[] NOT NULL,
     n smallint[] NOT NULL,
     PRIMARY KEY (item_id, house_id)
   )`,
  `CREATE TABLE IF NOT EXISTS item_state (
     item_id int NOT NULL,
     house_id int NOT NULL,
     latest_market int,
     latest_low int,
     latest_qty int,
     latest_at timestamptz,
     median14 int,
     days_of_data int NOT NULL DEFAULT 0,
     hours_listed_14d int NOT NULL DEFAULT 0,
     PRIMARY KEY (item_id, house_id)
   )`,
  // Additive and idempotent: runs on every collector start against the live database. Median of the hourly lowest buyout (the norm Auctionator's price is compared with).
  "ALTER TABLE item_state ADD COLUMN IF NOT EXISTS median_low14 int",
  // Crafts: recipes, their reagents, the sync work queue and the last completed pass. Vendor price is integer copper.
  "ALTER TABLE item ADD COLUMN IF NOT EXISTS vendor_price int",
  // Whether the item can be worn; NULL until the collector has asked Blizzard.
  "ALTER TABLE item ADD COLUMN IF NOT EXISTS equippable boolean",
  `CREATE TABLE IF NOT EXISTS recipe (
     id int PRIMARY KEY,
     profession_id int NOT NULL,
     profession_name text NOT NULL,
     name text NOT NULL,
     crafted_item_id int NOT NULL,
     crafted_quantity real NOT NULL
   )`,
  "CREATE INDEX IF NOT EXISTS recipe_profession_idx ON recipe (profession_id)",
  `CREATE TABLE IF NOT EXISTS recipe_reagent (
     recipe_id int NOT NULL,
     item_id int NOT NULL,
     quantity int NOT NULL,
     PRIMARY KEY (recipe_id, item_id)
   )`,
  `CREATE TABLE IF NOT EXISTS recipe_pending (
     recipe_id int PRIMARY KEY,
     profession_id int NOT NULL,
     profession_name text NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS recipe_sync (
     id boolean PRIMARY KEY DEFAULT true,
     completed_at timestamptz
   )`,
  // Sales signals: the listings of the last synced snapshot, which snapshot that is, and per-day counts.
  `CREATE TABLE IF NOT EXISTS listing_live (
     house_id int NOT NULL,
     id bigint NOT NULL,
     item_id int NOT NULL,
     unit_price bigint NOT NULL,
     quantity int NOT NULL,
     band smallint NOT NULL,
     commodity boolean NOT NULL,
     PRIMARY KEY (house_id, id)
   )`,
  `CREATE TABLE IF NOT EXISTS listing_mark (
     house_id int NOT NULL,
     commodity boolean NOT NULL,
     snapshot_at timestamptz NOT NULL,
     PRIMARY KEY (house_id, commodity)
   )`,
  `CREATE TABLE IF NOT EXISTS sale_daily (
     item_id int NOT NULL,
     house_id int NOT NULL,
     day date NOT NULL,
     sold_units int NOT NULL,
     sold_value bigint NOT NULL,
     left_early int NOT NULL,
     ran_out int NOT NULL,
     PRIMARY KEY (item_id, house_id, day)
   )`,
];

export const TABLES = ["item", "item_name_miss", "snapshot_mark", "hour_log", "price_hourly", "price_daily", "rhythm", "item_state", "recipe", "recipe_reagent", "recipe_pending", "recipe_sync", "listing_live", "listing_mark", "sale_daily"] as const;
