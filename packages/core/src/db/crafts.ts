import { CONFIG } from "../config.js";
import { priceCraft, type Craft, type CraftItemState, type Timing } from "../craft.js";
import { isHouseStale, rhythmWindows } from "../verdict.js";
import type { Db } from "./db.js";
import { getHouseInfo, type HouseInfo } from "./read.js";

export async function listProfessions(db: Db): Promise<{ id: number; name: string; recipes: number }[]> {
  const { rows } = await db.query<{ id: number; name: string; recipes: number }>(
    "SELECT profession_id AS id, MIN(profession_name) AS name, COUNT(*)::int AS recipes FROM recipe GROUP BY profession_id ORDER BY MIN(profession_name), profession_id",
  );
  return rows;
}

type RecipeRow = { id: number; profession_id: number; name: string; crafted_item_id: number; crafted_quantity: number };
type ReagentRow = { recipe_id: number; item_id: number; quantity: number };
type ItemRow = { id: number; name: string | null; quality: number | null; vendor_price: number | null; latest_market: number | null; latest_low: number | null; latest_at: Date | null };

/** Recipes of the given professions priced against the house's latest state. Four queries however many recipes there are. */
export async function getCrafts(db: Db, houseId: number, professionIds: number[], now: Date): Promise<{ crafts: Craft[]; house: HouseInfo }> {
  const house = await getHouseInfo(db, houseId, now);
  if (professionIds.length === 0) return { crafts: [], house };

  const recipes = (
    await db.query<RecipeRow>(
      "SELECT id, profession_id, name, crafted_item_id, crafted_quantity FROM recipe WHERE profession_id = ANY($1::int[]) ORDER BY id",
      [professionIds],
    )
  ).rows;
  if (recipes.length === 0) return { crafts: [], house };

  const recipeIds = recipes.map((r) => r.id);
  const [reagentRows, itemRows] = await Promise.all([
    db.query<ReagentRow>("SELECT recipe_id, item_id, quantity FROM recipe_reagent WHERE recipe_id = ANY($1::int[]) ORDER BY recipe_id, item_id", [recipeIds]),
    db.query<ItemRow>(
      `WITH ids AS (
         SELECT crafted_item_id AS id FROM recipe WHERE id = ANY($1::int[])
         UNION SELECT item_id FROM recipe_reagent WHERE recipe_id = ANY($1::int[])
       )
       SELECT ids.id, i.name, i.quality, i.vendor_price, s.latest_market, s.latest_low, s.latest_at
         FROM ids
         LEFT JOIN item i ON i.id = ids.id
         LEFT JOIN item_state s ON s.item_id = ids.id AND s.house_id = $2`,
      [recipeIds, houseId],
    ),
  ]);
  const itemIds = itemRows.rows.map((r) => r.id);
  const rhythmRows = await db.query<{ item_id: number; ratio_sum: number[]; n: number[] }>(
    "SELECT item_id, ratio_sum, n FROM rhythm WHERE house_id = $1 AND item_id = ANY($2::int[])",
    [houseId, itemIds],
  );

  const items = new Map<number, CraftItemState>(
    itemRows.rows.map((r) => [
      r.id,
      { id: r.id, name: r.name, quality: r.quality, latestMarket: r.latest_market, latestLow: r.latest_low, latestAt: r.latest_at, vendorPrice: r.vendor_price },
    ]),
  );

  const missing: Timing = { missing: house.weeksOfData < CONFIG.rhythmMinWeeks ? "history" : "pattern" };
  const timings = new Map<number, { best: Timing; worst: Timing }>();
  for (const r of rhythmRows.rows) {
    const w = rhythmWindows({ ratioSum: r.ratio_sum, n: r.n, weeksOfData: house.weeksOfData });
    timings.set(r.item_id, w ? { best: { block: w.best }, worst: { block: w.worst } } : { best: missing, worst: missing });
  }
  for (const id of itemIds) if (!timings.has(id)) timings.set(id, { best: missing, worst: missing });

  const reagents = new Map<number, { itemId: number; quantity: number }[]>();
  for (const r of reagentRows.rows) {
    const list = reagents.get(r.recipe_id) ?? [];
    list.push({ itemId: r.item_id, quantity: r.quantity });
    reagents.set(r.recipe_id, list);
  }

  const stale = isHouseStale(house.dataHour, now);
  const crafts = recipes.map((r) =>
    priceCraft({
      recipe: { id: r.id, professionId: r.profession_id, name: r.name, craftedItemId: r.crafted_item_id, craftedQuantity: r.crafted_quantity, reagents: reagents.get(r.id) ?? [] },
      items,
      timings,
      listedAnchor: house.stateHour,
      stale,
    }),
  );
  crafts.sort((a, b) => {
    if (a.profit === null || b.profit === null) return a.profit === b.profit ? a.name.localeCompare(b.name) : a.profit === null ? 1 : -1;
    return b.profit - a.profit || a.name.localeCompare(b.name);
  });
  return { crafts, house };
}
