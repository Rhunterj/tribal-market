import type { Kind } from "@tribal-market/core/db";

export type Item = { id: number; name: string; quality: number; icon: string | null };

export type Api = {
  fetchSnapshot(
    houseId: number,
    kind: Kind,
    ifModifiedSince: Date | null,
  ): Promise<{ status: "unchanged" } | { status: "ok"; lastModified: Date; body: unknown }>;
  /** The item, or null when neither namespace knows it (a definite miss). Throws on any other failure. */
  fetchItem(id: number): Promise<Item | null>;
};

export type ApiEnv = { clientId: string; clientSecret: string; region: string; rulesetId: number };

const LOCALE = "en_GB";
const RETRY_WAITS_MS = [2000, 4000, 8000];
const SNAPSHOT_TIMEOUT_MS = 120_000;
const SHORT_TIMEOUT_MS = 30_000;
const QUALITY: Record<string, number> = { POOR: 0, COMMON: 1, UNCOMMON: 2, RARE: 3, EPIC: 4, LEGENDARY: 5 };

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
        const body = (await res.json()) as { name?: unknown; quality?: { type?: unknown } };
        if (typeof body.name !== "string" || body.name === "") continue;
        const type = body.quality?.type;
        return { id, name: body.name, quality: (typeof type === "string" ? QUALITY[type] : undefined) ?? 1, icon: null };
      }
      return null;
    },
  };
}
