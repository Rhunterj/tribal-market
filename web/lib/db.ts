import { pgDb } from "@tribal-market/core/db";

let shared: ReturnType<typeof pgDb> | undefined;

/** One pool per server instance, created on first use. The build prerenders / and /crafts, so it needs DATABASE_URL and HOUSE_ID. */
export function db() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return (shared ??= pgDb(url));
}

export function houseId(): number {
  const raw = process.env.HOUSE_ID;
  const id = Number(raw);
  if (!raw || !Number.isInteger(id)) throw new Error(`HOUSE_ID must be an integer, got ${JSON.stringify(raw)}`);
  return id;
}

const FACTIONS = ["Horde", "Alliance", "Neutral"] as const;
export type Faction = (typeof FACTIONS)[number];

/** The faction of HOUSE_ID's auction house, as the game's UnitFactionGroup names it (FACTION, default Horde). */
export function faction(): Faction {
  const raw = process.env.FACTION;
  if (!raw) return "Horde";
  const found = FACTIONS.find((f) => f === raw);
  if (!found) throw new Error(`FACTION must be one of ${FACTIONS.join(", ")}, got ${JSON.stringify(raw)}`);
  return found;
}
