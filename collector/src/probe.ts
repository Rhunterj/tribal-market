import { mkdirSync, writeFileSync } from "node:fs";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required environment variable ${name}. Set it in .env (see .env.example).`);
    process.exit(1);
  }
  return value;
}

const clientId = requireEnv("BLIZZARD_CLIENT_ID");
const clientSecret = requireEnv("BLIZZARD_CLIENT_SECRET");
const region = process.env.REGION || "eu";
const ruleset = process.env.RULESET_ID || "1";
const apiBase = `https://${region}.api.blizzard.com`;
const dynamicNs = `dynamic-forever-${region}`;
const staticNs = `static-forever-${region}`;
const locale = "en_GB";
const outDir = "probe-out";

mkdirSync(outDir, { recursive: true });

async function getToken(): Promise<string> {
  const res = await fetch("https://oauth.battle.net/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) {
    console.error(`Token request failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
    process.exit(1);
  }
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) {
    console.error("Token response had no access_token");
    process.exit(1);
  }
  return json.access_token;
}

const token = await getToken();

function listingsOf(body: unknown): unknown[] | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const rec = body as Record<string, unknown>;
  for (const key of ["auctions", "results", "listings"]) {
    if (Array.isArray(rec[key])) return rec[key];
  }
  return undefined;
}

async function probe(label: string, path: string, namespace: string): Promise<unknown> {
  const url = `${apiBase}${path}?namespace=${namespace}&locale=${locale}`;
  console.log(`\n=== ${label}\nURL: ${url}`);
  let res: Response;
  try {
    res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch (err) {
    console.log(`Request failed: ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  }
  const text = await res.text();
  console.log(`Status: ${res.status}`);
  console.log(`Last-Modified: ${res.headers.get("last-modified") ?? "(none)"}`);
  console.log(`Bytes: ${Buffer.byteLength(text)}`);
  if (!res.ok) {
    console.log(`Body: ${text.slice(0, 300)}`);
    return undefined;
  }
  writeFileSync(`${outDir}/${label}.json`, text);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    console.log("Body is not JSON");
    return undefined;
  }
  if (typeof body === "object" && body !== null) {
    console.log(`Top-level keys: ${Object.keys(body).join(", ")}`);
  }
  const listings = listingsOf(body);
  if (listings) {
    console.log(`Listing count: ${listings.length}`);
    console.log(`First 3 listings: ${JSON.stringify(listings.slice(0, 3), null, 2)}`);
  }
  return body;
}

const index = await probe("index", `/data/wow/ruleset/${ruleset}/auctions/`, dynamicNs);

const houseIds = new Set<string>();
const indexRec = index as Record<string, unknown> | undefined;
for (const key of Object.keys(indexRec ?? {})) {
  const value = indexRec?.[key];
  if (!Array.isArray(value)) continue;
  for (const entry of value) {
    if (typeof entry === "object" && entry !== null && "id" in entry) {
      houseIds.add(String((entry as { id: unknown }).id));
    }
  }
}
console.log(`\nHouse IDs found in index: ${[...houseIds].join(", ") || "(none)"}`);

let firstItemId: string | undefined;
for (const id of houseIds) {
  const house = await probe(`house-${id}`, `/data/wow/ruleset/${ruleset}/auctions/${id}`, dynamicNs);
  await probe(`house-${id}-commodities`, `/data/wow/ruleset/${ruleset}/auctions/${id}/commodities`, dynamicNs);
  if (!firstItemId) {
    const first = listingsOf(house)?.[0] as { item?: { id?: unknown } } | undefined;
    if (first?.item?.id !== undefined) firstItemId = String(first.item.id);
  }
}

if (firstItemId) {
  await probe(`item-${firstItemId}`, `/data/wow/item/${firstItemId}`, staticNs);
} else {
  console.log("\nNo item ID found in first listing; skipping item endpoint.");
}
