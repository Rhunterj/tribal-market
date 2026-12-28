import { CONFIG, parseListings, parseSnapshot, reduceListings, type SaleListing } from "@tribal-market/core";
import {
  getSnapshotMark,
  pendingRecipes,
  prune,
  queueRecipes,
  recipeSyncDue,
  recordNameMisses,
  refreshState,
  saveRecipes,
  syncListings,
  pruneSales,
  unknownItemIds,
  upsertItems,
  writeHour,
  type Db,
  type Kind,
  type RecipeRef,
  type RecipeRow,
} from "@tribal-market/core/db";
import type { Api, Item } from "./blizzard.js";
import { describeError } from "./errors.js";

const KINDS: Kind[] = ["items", "commodities"];
const NAMES_PER_RUN = 500;
const NAME_CONCURRENCY = 10;
const RECIPES_PER_RUN = 500;
const RECIPE_CONCURRENCY = 10;
const MIN_SALES_PARSE_SHARE = 0.999;

const truncateToUtcHour = (d: Date) => new Date(Math.floor(d.getTime() / 3_600_000) * 3_600_000);

type KindResult = {
  result: "written" | "unchanged";
  newSlots: number;
  /** For the sales stage, only when a snapshot was written. Parsed here so the raw body is not kept. */
  sales?: { listings: SaleListing[]; snapshotAt: Date; priced: number };
};

async function collectKind(db: Db, api: Api, houseId: number, kind: Kind): Promise<KindResult> {
  const mark = await getSnapshotMark(db, houseId, kind);
  const snapshot = await api.fetchSnapshot(houseId, kind, mark);
  if (snapshot.status === "unchanged" || (mark && snapshot.lastModified <= mark)) return { result: "unchanged", newSlots: 0 };
  const listings = parseSnapshot(snapshot.body);
  // An empty house is not a real market state for this auction house: treat it as a failed fetch, store nothing.
  if (listings.length === 0) throw new Error(`Blizzard ${kind} snapshot has no listings (Last-Modified ${snapshot.lastModified.toISOString()}); not stored`);
  const points = reduceListings(listings);
  const { newSlots } = await writeHour(db, {
    houseId,
    kind,
    hour: truncateToUtcHour(snapshot.lastModified),
    lastModified: snapshot.lastModified,
    points,
  });
  // Listings without a time_left are dropped by parseListings; if many are, the API changed and a sync would count them as gone.
  const priced = listings.reduce((n, l) => (l.unitPrice === null ? n : n + 1), 0);
  // The prices are already written: a failure here must not reject the kind.
  let sales: KindResult["sales"];
  try {
    sales = { listings: parseListings(snapshot.body), snapshotAt: snapshot.lastModified, priced };
  } catch (err) {
    console.error(`Sales stage failed (ignored): ${describeError(err)}`);
  }
  return { result: "written", newSlots, sales };
}

/** Records confirmed sales and listing exits for one kind. Throws on failure; the caller only logs it. */
async function syncSales(db: Db, houseId: number, kind: Kind, sales: NonNullable<KindResult["sales"]>, deadline: Date): Promise<void> {
  const { listings, snapshotAt, priced } = sales;
  if (listings.length === 0 || listings.length < priced * MIN_SALES_PARSE_SHARE) throw new Error(`${kind}: only ${listings.length} of ${priced} priced listings are usable; not synced`);
  const r = await syncListings(db, { houseId, commodity: kind === "commodities", snapshotAt, listings, deadline });
  console.log(
    r.recorded
      ? `sales ${kind}: ${r.sold} sold, ${r.leftEarly} left early, ${r.ranOut} ran out (+${r.added} -${r.removed} listings)`
      : r.reason === "baseline"
        ? `sales ${kind}: baseline of ${listings.length} listings`
        : `sales ${kind}: not recorded (${r.reason}), ${listings.length} listings`,
  );
}

async function fetchNames(api: Api, ids: number[]): Promise<{ found: Item[]; missed: number[]; failed: number }> {
  const found: Item[] = [];
  const missed: number[] = [];
  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++]!;
      try {
        const item = await api.fetchItem(id);
        if (item) found.push(item);
        else missed.push(id);
      } catch {
        failed++; // transient: not remembered, tried again next run
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(NAME_CONCURRENCY, ids.length) }, worker));
  return { found, missed, failed };
}

async function fetchRecipes(api: Api, refs: RecipeRef[]): Promise<{ saved: RecipeRow[]; skipped: number[]; failed: number }> {
  const saved: RecipeRow[] = [];
  const skipped: number[] = [];
  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < refs.length) {
      const ref = refs[next++]!;
      try {
        const recipe = await api.fetchRecipe(ref.recipeId);
        if (recipe) saved.push({ ...recipe, professionId: ref.professionId, professionName: ref.professionName });
        else skipped.push(ref.recipeId);
      } catch {
        failed++; // transient: stays pending, tried again next run
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(RECIPE_CONCURRENCY, refs.length) }, worker));
  return { saved, skipped, failed };
}

/**
 * Collects the latest snapshot of each kind. The kinds are independent: one failing does not stop the other
 * from being written, and the first error is rethrown afterwards.
 */
export async function collectOnce(
  db: Db,
  api: Api,
  opts: { houseId: number; now: Date },
): Promise<{ items: "written" | "unchanged"; commodities: "written" | "unchanged"; newSlots: number; namesFetched: number; recipesSaved: number }> {
  const settled = await Promise.allSettled(KINDS.map((kind) => collectKind(db, api, opts.houseId, kind)));
  const [items, commodities] = settled;
  const ok = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));

  let namesFetched = 0;
  let stageError: unknown;
  if (ok.some((r) => r.result === "written")) {
    try {
      await refreshState(db, opts.houseId, opts.now);
      await prune(db, opts.now);
    } catch (err) {
      stageError = err;
    }
  }
  // Sales stage: one kind at a time to bound memory; nothing here can fail the run. One time budget for all of it.
  const salesDeadline = new Date(Date.now() + CONFIG.salesStageSeconds * 1000);
  for (const [i, kind] of KINDS.entries()) {
    const s = settled[i]!;
    if (s.status !== "fulfilled" || !s.value.sales) continue;
    try {
      await syncSales(db, opts.houseId, kind, s.value.sales, salesDeadline);
    } catch (err) {
      console.error(`Sales stage failed (ignored): ${describeError(err)}`);
    }
    s.value.sales = undefined;
  }
  if (ok.some((r) => r.result === "written")) {
    try {
      await pruneSales(db, opts.now, salesDeadline);
    } catch (err) {
      console.error(`Sales stage failed (ignored): ${describeError(err)}`);
    }
  }
  // Recipes come before names so that new ingredient and product ids are named in the same run.
  let recipesSaved = 0;
  if (ok.length > 0) {
    try {
      if (await recipeSyncDue(db, opts.now)) {
        const index = await api.fetchRecipeIndex();
        if (index.length === 0) throw new Error("Blizzard returned an empty recipe index");
        await queueRecipes(db, index);
      }
      const pending = await pendingRecipes(db, RECIPES_PER_RUN);
      if (pending.length > 0) {
        const { saved, skipped, failed } = await fetchRecipes(api, pending);
        await saveRecipes(db, saved, skipped, opts.now);
        recipesSaved = saved.length;
        const remaining = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM recipe_pending")).rows[0]!.n;
        console.log(`recipes: ${saved.length} saved, ${skipped.length} skipped, ${failed} failed, ${remaining} pending`);
      }
    } catch (err) {
      console.error(`Recipe stage failed (ignored): ${describeError(err)}`);
    }
  }
  // Names are fetched on every run that reached Blizzard, new snapshot or not, so a backlog drains between snapshots.
  if (ok.length > 0) {
    try {
      const { found, missed, failed } = await fetchNames(api, await unknownItemIds(db, NAMES_PER_RUN, opts.now));
      await upsertItems(db, found);
      await recordNameMisses(db, missed, opts.now);
      namesFetched = found.length;
      console.log(`names: ${found.length} named, ${missed.length} not found, ${failed} failed`);
    } catch (err) {
      console.error(`Name stage failed (ignored): ${describeError(err)}`);
    }
  }

  const kindError = settled.find((s) => s.status === "rejected")?.reason;
  if (kindError !== undefined) {
    // The Blizzard error stays the headline; a later failure rides along as its cause.
    if (stageError !== undefined && kindError instanceof Error && kindError.cause === undefined) kindError.cause = stageError;
    throw kindError;
  }
  if (stageError !== undefined) throw stageError;
  return {
    items: (items as PromiseFulfilledResult<{ result: "written" | "unchanged" }>).value.result,
    commodities: (commodities as PromiseFulfilledResult<{ result: "written" | "unchanged" }>).value.result,
    newSlots: ok.reduce((sum, r) => sum + r.newSlots, 0),
    namesFetched,
    recipesSaved,
  };
}
