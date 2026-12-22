import { pgDb } from "@wowah/core/db";

let shared: ReturnType<typeof pgDb> | undefined;

/** One pool per server instance, created on first use (never at import time, so builds need no env). */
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
