import { CONFIG } from "../config.js";
import { priceCraft, type Craft, type CraftItemState, type Timing } from "../craft.js";
import { saleSignal, type SaleStats } from "../sale-signal.js";
import { isHouseStale, rhythmWindows } from "../verdict.js";
import type { Db } from "./db.js";
import { getHouseInfo, type HouseInfo } from "./read.js";
import { getSaleStats } from "./sale-read.js";

export async function listProfessions(db: Db): Promise<{ id: number; name: string; recipes: number }[]> {
  const { rows } = await db.query<{ id: number; name: string; recipes: number }>(
    "SELECT profession_id AS id, MIN(profession_name) AS name, COUNT(*)::int AS recipes FROM recipe GROUP BY profession_id ORDER BY MIN(profession_name), profession_id",
  );
  return rows;
}

type RecipeRow = { id: number; profession_id: number; name: string; crafted_item_id: number; crafted_quantity: number; reagents: { itemId: number; quantity: number }[] };
type ItemRow = { id: number; name: string | null; quality: number | null; vendor_price: number | null; equippable: boolean | null; median_low14: number | null; latest_market: number | null; latest_low: number | null; latest_at: Date | null; latest_qty: number | null };

const ITEM_IDS_OF_RECIPES = `SELECT crafted_item_id AS id FROM recipe WHERE id = ANY($1::int[])
  UNION SELECT item_id FROM recipe_reagent WHERE recipe_id = ANY($1::int[])`;

/** Recipes of the given professions priced against the house's latest state. Five queries however many recipes there are. */
export async function getCrafts(db: Db, houseId: number, professionIds: number[], now: Date): Promise<{ crafts: Craft[]; house: HouseInfo }> {
  const house = await getHouseInfo(db, houseId, now);
  if (professionIds.length === 0) return { crafts: [], house };

  const recipes = (
    await db.query<RecipeRow>(
      `SELECT r.id, r.profession_id, r.name, r.crafted_item_id, r.crafted_quantity,
              COALESCE((SELECT jsonb_agg(jsonb_build_object('itemId', g.item_id, 'quantity', g.quantity) ORDER BY g.item_id)
                          FROM recipe_reagent g WHERE g.recipe_id = r.id), '[]'::jsonb) AS reagents
         FROM recipe r WHERE r.profession_id = ANY($1::int[]) ORDER BY r.id`,
      [professionIds],
    )
  ).rows;
  if (recipes.length === 0) return { crafts: [], house };

  const recipeIds = recipes.map((r) => r.id);
  const itemIds = [...new Set(recipes.flatMap((r) => [r.crafted_item_id, ...r.reagents.map((g) => g.itemId)]))];
  const [itemRows, rhythmRows, saleStats] = await Promise.all([
    db.query<ItemRow>(
      `WITH ids AS (${ITEM_IDS_OF_RECIPES})
       SELECT ids.id, i.name, i.quality, i.vendor_price, s.latest_market, s.latest_low, s.latest_at, s.latest_qty,
              (to_jsonb(i)->>'equippable')::boolean AS equippable, (to_jsonb(s)->>'median_low14')::int AS median_low14
         FROM ids
         LEFT JOIN item i ON i.id = ids.id
         LEFT JOIN item_state s ON s.item_id = ids.id AND s.house_id = $2`,
      [recipeIds, houseId],
    ),
    db.query<{ item_id: number; ratio_sum: number[]; n: number[] }>(
      `SELECT item_id, ratio_sum, n FROM rhythm WHERE house_id = $2 AND item_id IN (${ITEM_IDS_OF_RECIPES})`,
      [recipeIds, houseId],
    ),
    // Its own query: it alone has to survive a database without sale_daily.
    // Sale tags are an extra: a failure here costs the tags, not the page.
    getSaleStats(db, houseId, [...new Set(recipes.map((r) => r.crafted_item_id))], now).catch((err: unknown) => {
      console.error("sale stats failed (ignored):", err instanceof Error ? err.message : err);
      return new Map<number, SaleStats>();
    }),
  ]);

  const items = new Map<number, CraftItemState>(
    itemRows.rows.map((r) => [
      r.id,
      { id: r.id, name: r.name, quality: r.quality, latestMarket: r.latest_market, latestLow: r.latest_low, latestAt: r.latest_at, vendorPrice: r.vendor_price, medianLow: r.median_low14, latestQty: r.latest_qty },
    ]),
  );

  const missing: Timing = { missing: house.weeksOfData < CONFIG.rhythmMinWeeks ? "history" : "pattern" };
  const timings = new Map<number, { best: Timing; worst: Timing }>();
  for (const r of rhythmRows.rows) {
    const w = rhythmWindows({ ratioSum: r.ratio_sum, n: r.n, weeksOfData: house.weeksOfData });
    timings.set(r.item_id, w ? { best: { block: w.best }, worst: { block: w.worst } } : { best: missing, worst: missing });
  }
  for (const id of itemIds) if (!timings.has(id)) timings.set(id, { best: missing, worst: missing });

  // A product Blizzard has no item record for (no name) is treated as gear: on this realm those are almost all crafted armour.
  const gear = new Set(itemRows.rows.filter((r) => r.equippable === true || r.name === null).map((r) => r.id));
  const stale = isHouseStale(house.dataHour, now);
  const crafts = recipes.map((r) =>
    priceCraft({
      recipe: { id: r.id, professionId: r.profession_id, name: r.name, craftedItemId: r.crafted_item_id, craftedQuantity: r.crafted_quantity, reagents: r.reagents },
      items,
      timings,
      listedAnchor: house.stateHour,
      stale,
      gear: gear.has(r.crafted_item_id),
      sale: saleSignal(saleStats.get(r.crafted_item_id)),
    }),
  );
  // Trustworthy profits first (proven to sell, or a deep market that is not gear), then the other profits
  // (dead stock, unproven gear, thin markets), then recipes without a profit.
  const tier = (c: Craft) => (c.profit === null ? 2 : c.sale?.kind !== "dead" && (c.sale?.kind === "sells" || !(c.gear || c.thin)) ? 0 : 1);
  crafts.sort((a, b) => tier(a) - tier(b) || (b.profit ?? 0) - (a.profit ?? 0) || a.name.localeCompare(b.name));
  return { crafts, house };
}
