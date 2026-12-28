import type { Kind, RecipeRef, RecipeRow } from "@tribal-market/core/db";

export type Item = { id: number; name: string; quality: number; icon: string | null; vendorPrice: number | null; equippable: boolean };

export type Api = {
  fetchSnapshot(
    houseId: number,
    kind: Kind,
    ifModifiedSince: Date | null,
  ): Promise<{ status: "unchanged" } | { status: "ok"; lastModified: Date; body: unknown }>;
  /** The item, or null when neither namespace knows it (a definite miss). Throws on any other failure. */
  fetchItem(id: number): Promise<Item | null>;
  /** Every recipe of every profession, de-duplicated by recipe id. Throws on any non-OK response. */
  fetchRecipeIndex(): Promise<RecipeRef[]>;
  /** The recipe, or null when it is unknown or makes no item. Throws on any other failure. */
  fetchRecipe(id: number): Promise<Omit<RecipeRow, "professionId" | "professionName"> | null>;
};

export type ApiEnv = { clientId: string; clientSecret: string; region: string; rulesetId: number };

const LOCALE = "en_GB";
const RETRY_WAITS_MS = [2000, 4000, 8000];
const SNAPSHOT_TIMEOUT_MS = 120_000;
const SHORT_TIMEOUT_MS = 30_000;
const QUALITY: Record<string, number> = { POOR: 0, COMMON: 1, UNCOMMON: 2, RARE: 3, EPIC: 4, LEGENDARY: 5 };

const isId = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const asRecord = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const retryable = (status: number) => status === 429 || status >= 500;

/** Fetches with a per-attempt timeout, retrying 429, 5xx and network failures after 2s, 4s, 8s. Returns the last response otherwise. */
async function fetchWithRetry(fetchImpl: typeof fetch, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const wait = RETRY_WAITS_MS[attempt];
    try {
      const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (!retryable(res.status) || wait === undefined) return res;
      await res.body?.cancel();
    } catch (err) {
      if (wait === undefined) throw err;
    }
    await sleep(wait);
  }
}

async function getToken(env: ApiEnv, fetchImpl: typeof fetch): Promise<string> {
  const res = await fetchWithRetry(
    fetchImpl,
    "https://oauth.battle.net/token",
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${env.clientId}:${env.clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    },
    SHORT_TIMEOUT_MS,
  );
  if (!res.ok) throw new Error(`Blizzard token request failed: HTTP ${res.status}`);
  const json = (await res.json()) as { access_token?: unknown };
  if (typeof json.access_token !== "string" || json.access_token === "") throw new Error("Blizzard token response had no access_token");
  return json.access_token;
}

export async function createApi(env: ApiEnv, fetchImpl: typeof fetch = fetch): Promise<Api> {
  const token = await getToken(env, fetchImpl);
  const base = `https://${env.region}.api.blizzard.com`;
  const staticQuery = `namespace=static-forever-${env.region}&locale=${LOCALE}`;
  const dynamicQuery = `namespace=dynamic-forever-${env.region}&locale=${LOCALE}`;

  return {
    async fetchSnapshot(houseId, kind, ifModifiedSince) {
      const path = `/data/wow/ruleset/${env.rulesetId}/auctions/${houseId}${kind === "commodities" ? "/commodities" : ""}`;
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (ifModifiedSince) headers["If-Modified-Since"] = ifModifiedSince.toUTCString();
      const res = await fetchWithRetry(fetchImpl, `${base}${path}?${dynamicQuery}`, { headers }, SNAPSHOT_TIMEOUT_MS);
      if (res.status === 304) return { status: "unchanged" };
      if (!res.ok) throw new Error(`Blizzard ${kind} snapshot request failed: HTTP ${res.status}`);
      const header = res.headers.get("last-modified");
      const lastModified = header ? new Date(header) : null;
      if (!lastModified || Number.isNaN(lastModified.getTime())) {
        throw new Error(`Blizzard ${kind} snapshot has no parseable Last-Modified header (${header ?? "absent"})`);
      }
      return { status: "ok", lastModified, body: await res.json() };
    },

    async fetchItem(id) {
      for (const namespace of [`static-forever-${env.region}`, `static-classic1x-${env.region}`]) {
        const res = await fetchWithRetry(
          fetchImpl,
          `${base}/data/wow/item/${id}?namespace=${namespace}&locale=${LOCALE}`,
          { headers: { Authorization: `Bearer ${token}` } },
          SHORT_TIMEOUT_MS,
        );
        if (res.status === 404) continue;
        if (!res.ok) throw new Error(`Blizzard item ${id} request failed: HTTP ${res.status}`);
        const body = (await res.json()) as { name?: unknown; quality?: { type?: unknown }; purchase_price?: unknown; purchase_quantity?: unknown; inventory_type?: { type?: unknown } };
        const price = body.purchase_price;
        const stack = isId(body.purchase_quantity) ? body.purchase_quantity : 1;
        if (typeof body.name !== "string" || body.name === "") continue;
        const type = body.quality?.type;
        const slot = body.inventory_type?.type;
        const equippable = typeof slot === "string" && slot !== "" && slot !== "NON_EQUIP";
        return { id, name: body.name, quality: (typeof type === "string" ? QUALITY[type] : undefined) ?? 1, icon: null, vendorPrice: Number.isInteger(price) && (price as number) >= 0 ? Math.ceil((price as number) / stack) : null, equippable };
      }
      return null;
    },

    async fetchRecipeIndex() {
      const get = async (path: string): Promise<Record<string, unknown>> => {
        const res = await fetchWithRetry(fetchImpl, `${base}${path}?${staticQuery}`, { headers: { Authorization: `Bearer ${token}` } }, SHORT_TIMEOUT_MS);
        if (!res.ok) throw new Error(`Blizzard ${path} request failed: HTTP ${res.status}`);
        return asRecord(await res.json());
      };
      const refs = new Map<number, RecipeRef>();
      for (const entry of asArray((await get("/data/wow/profession/index")).professions)) {
        const { id: professionId, name } = asRecord(entry);
        if (!isId(professionId) || typeof name !== "string" || name.includes("[DNT]")) continue;
        for (const tier of asArray((await get(`/data/wow/profession/${professionId}`)).skill_tiers)) {
          const tierId = asRecord(tier).id;
          if (!isId(tierId)) continue;
          for (const category of asArray((await get(`/data/wow/profession/${professionId}/skill-tier/${tierId}`)).categories)) {
            for (const recipe of asArray(asRecord(category).recipes)) {
              const recipeId = asRecord(recipe).id;
              if (isId(recipeId) && !refs.has(recipeId)) refs.set(recipeId, { recipeId, professionId, professionName: name });
            }
          }
        }
      }
      return [...refs.values()];
    },

    async fetchRecipe(id) {
      const res = await fetchWithRetry(fetchImpl, `${base}/data/wow/recipe/${id}?${staticQuery}`, { headers: { Authorization: `Bearer ${token}` } }, SHORT_TIMEOUT_MS);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Blizzard recipe ${id} request failed: HTTP ${res.status}`);
      const body = asRecord(await res.json());
      const craftedItemId = asRecord(body.crafted_item).id;
      if (!isId(craftedItemId)) return null;
      const q = asRecord(body.crafted_quantity);
      const rawQuantity =
        typeof q.value === "number" ? q.value : typeof q.minimum === "number" && typeof q.maximum === "number" ? (q.minimum + q.maximum) / 2 : 1;
      const craftedQuantity = Number.isFinite(rawQuantity) && rawQuantity > 0 ? rawQuantity : 1;
      // A repeated ingredient is one reagent line: the store keys reagents by (recipe, item).
      const reagents = new Map<number, number>();
      for (const entry of asArray(body.reagents)) {
        const itemId = asRecord(asRecord(entry).reagent).id;
        const quantity = asRecord(entry).quantity;
        if (isId(itemId) && isId(quantity)) reagents.set(itemId, (reagents.get(itemId) ?? 0) + quantity);
      }
      return {
        id,
        name: typeof body.name === "string" ? body.name : `Recipe ${id}`,
        craftedItemId,
        craftedQuantity,
        reagents: [...reagents].map(([itemId, quantity]) => ({ itemId, quantity })),
      };
    },
  };
}
