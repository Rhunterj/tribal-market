import { CONFIG } from "./config.js";
import type { SaleSignal } from "./sale-signal.js";
import { isCurrentlyListed, isThin } from "./verdict.js";
import { VENDOR_ITEM_IDS } from "./vendor.js";

export type PriceSource = "auction" | "vendor";
export type CraftItemState = { id: number; name: string | null; quality: number | null; latestMarket: number | null; latestLow: number | null; latestAt: Date | null; vendorPrice: number | null; medianLow: number | null; latestQty: number | null };
export type Timing = { block: number } | { missing: "history" | "pattern" | "vendor" };
export type CraftIngredient = { itemId: number; name: string | null; quality: number | null; quantity: number; unitPrice: number | null; source: PriceSource | null; buy: Timing };
export type CraftReason = { kind: "stale" } | { kind: "product-unlisted" } | { kind: "no-price"; itemId: number; name: string | null };
export type Craft = {
  recipeId: number;
  professionId: number;
  name: string;
  productId: number;
  productName: string | null;
  productQuality: number | null;
  craftedQuantity: number;
  ingredients: CraftIngredient[];
  cost: number | null;
  saleValue: number | null;
  /** Which price the sale value uses: the current lowest listing, or the lower 14-day typical price. */
  salePrice: "current" | "typical" | null;
  /** The product is equippable; unknown counts as false. */
  gear: boolean;
  /** Units of the product listed now; null when it is not listed or the house is stale. */
  productQty: number | null;
  /** The product has so few units listed that its price is not to be trusted. */
  thin: boolean;
  /** What the recorded sales say about the product. */
  sale: SaleSignal;
  profit: number | null;
  marginPct: number | null;
  reason: CraftReason | null;
  sell: Timing;
  buy: Timing;
};

const HISTORY: Timing = { missing: "history" };
const VENDOR: Timing = { missing: "vendor" };

/** Unit price of one ingredient: vendor list item → min(vendor price, market if listed); otherwise market if listed; otherwise null. */
export function ingredientPrice(item: CraftItemState, listed: boolean): { unitPrice: number; source: PriceSource } | null {
  const market = listed && item.latestMarket !== null && item.latestMarket > 0 ? item.latestMarket : null;
  const vendor = VENDOR_ITEM_IDS.has(item.id) && item.vendorPrice !== null && Number.isInteger(item.vendorPrice) && item.vendorPrice > 0 ? item.vendorPrice : null;
  if (vendor !== null && (market === null || vendor <= market)) return { unitPrice: vendor, source: "vendor" };
  if (market !== null) return { unitPrice: market, source: "auction" };
  return null;
}

export function priceCraft(input: {
  recipe: { id: number; professionId: number; name: string; craftedItemId: number; craftedQuantity: number; reagents: { itemId: number; quantity: number }[] };
  items: Map<number, CraftItemState>;
  timings: Map<number, { best: Timing; worst: Timing }>;
  listedAnchor: Date | null;
  stale: boolean;
  gear?: boolean;
  sale?: SaleSignal;
}): Craft {
  const { recipe, items, timings, listedAnchor, stale, gear = false, sale = null } = input;
  const itemOf = (id: number): CraftItemState => items.get(id) ?? { id, name: null, quality: null, latestMarket: null, latestLow: null, latestAt: null, vendorPrice: null, medianLow: null, latestQty: null };

  // The price source is decided as if the house were fresh: it picks the timing, then a stale house nulls the prices.
  const decided = recipe.reagents.map((r) => {
    const item = itemOf(r.itemId);
    return { r, item, price: ingredientPrice(item, isCurrentlyListed(item.latestAt, listedAnchor)) };
  });
  const ingredients: CraftIngredient[] = decided.map(({ r, item, price }) => ({
    itemId: r.itemId,
    name: item.name,
    quality: item.quality,
    quantity: r.quantity,
    unitPrice: stale ? null : (price?.unitPrice ?? null),
    source: stale ? null : (price?.source ?? null),
    buy: price?.source === "vendor" ? VENDOR : (timings.get(r.itemId)?.worst ?? HISTORY),
  }));

  const product = itemOf(recipe.craftedItemId);
  const productListed = isCurrentlyListed(product.latestAt, listedAnchor) && product.latestLow !== null && product.latestLow > 0;
  const productQty = !stale && productListed ? product.latestQty : null;
  const sell = timings.get(recipe.craftedItemId)?.best ?? HISTORY;

  let buy: Timing | null = null;
  let costliest = -1;
  decided.forEach((d, k) => {
    if (d.price?.source !== "auction") return;
    const spend = d.r.quantity * d.price.unitPrice;
    if (spend > costliest) {
      costliest = spend;
      buy = ingredients[k]!.buy;
    }
  });
  buy ??= ingredients.find((_, k) => decided[k]!.price?.source !== "vendor")?.buy ?? VENDOR;

  const unpriced = ingredients.find((i) => i.unitPrice === null);
  const cost = stale || unpriced ? null : ingredients.reduce((sum, i) => sum + i.quantity * i.unitPrice!, 0);
  // The current lowest listing may be a temporary spike: never value a sale above the 14-day typical price.
  const typical = product.medianLow !== null && Number.isInteger(product.medianLow) && product.medianLow > 0 ? product.medianLow : null;
  let saleValue: number | null = null;
  let salePrice: Craft["salePrice"] = null;
  if (!stale && productListed) {
    salePrice = typical !== null && typical < product.latestLow! ? "typical" : "current";
    const unit = salePrice === "typical" ? typical! : product.latestLow!;
    saleValue = Math.floor((unit * recipe.craftedQuantity * (100 - CONFIG.ahCutPercent)) / 100);
  }
  const profit = cost !== null && saleValue !== null ? saleValue - cost : null;
  const marginPct = profit !== null && cost !== null && cost > 0 ? Math.round((profit / cost) * 100) : null;

  const reason: CraftReason | null = stale
    ? { kind: "stale" }
    : !productListed
      ? { kind: "product-unlisted" }
      : unpriced
        ? { kind: "no-price", itemId: unpriced.itemId, name: unpriced.name }
        : null;

  return {
    recipeId: recipe.id,
    professionId: recipe.professionId,
    name: recipe.name,
    productId: recipe.craftedItemId,
    productName: product.name,
    productQuality: product.quality,
    craftedQuantity: recipe.craftedQuantity,
    ingredients,
    cost,
    saleValue,
    salePrice,
    gear,
    productQty,
    thin: isThin(productQty),
    sale,
    profit,
    marginPct,
    reason,
    sell,
    buy: buy as Timing,
  };
}
