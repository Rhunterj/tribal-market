import { applySchema, pgDb, tableSizes } from "@tribal-market/core/db";
import { createApi } from "./blizzard.js";
import { collectOnce } from "./collect.js";
import { describeError } from "./errors.js";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required environment variable ${name}.`);
    process.exit(1);
  }
  return value;
}

function requireInt(name: string): number {
  const value = Number(requireEnv(name));
  if (!Number.isInteger(value) || value <= 0) {
    console.error(`Environment variable ${name} must be a positive integer.`);
    process.exit(1);
  }
  return value;
}

const clientId = requireEnv("BLIZZARD_CLIENT_ID");
const clientSecret = requireEnv("BLIZZARD_CLIENT_SECRET");
const databaseUrl = requireEnv("DATABASE_URL");
const region = requireEnv("REGION");
const rulesetId = requireInt("RULESET_ID");
const houseId = requireInt("HOUSE_ID");

const db = pgDb(databaseUrl);
const started = Date.now();
const seconds = () => ((Date.now() - started) / 1000).toFixed(1);

try {
  await applySchema(db);
  const api = await createApi({ clientId, clientSecret, region, rulesetId });
  const result = await collectOnce(db, api, { houseId, now: new Date() });
  console.log(
    `items: ${result.items}, commodities: ${result.commodities}, newSlots: ${result.newSlots}, namesFetched: ${result.namesFetched} (${seconds()}s)`,
  );
  const sizes = await tableSizes(db);
  console.log(sizes.map((s) => `${s.table} ${(s.bytes / 1e6).toFixed(1)} MB`).join(", "));
} catch (err) {
  console.error(`Collection failed after ${seconds()}s: ${describeError(err)}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
