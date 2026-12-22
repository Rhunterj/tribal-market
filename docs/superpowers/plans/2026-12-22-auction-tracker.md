# WoW Forever Auction Tracker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Collect EU PvP Horde auction prices for WoW Forever every hour, keep a history, and show "good or bad time to sell" per item on a web dashboard and in in-game tooltips.

**Architecture:** A TypeScript collector runs hourly in GitHub Actions, reduces each Blizzard snapshot to one price point per item and writes it to Neon Postgres. A Next.js app on Vercel reads the same database for charts and serves a generated Lua data file; a PowerShell script on the PC copies that file into a small WoW addon that adds tooltip lines. All price maths and all SQL live in one shared package so collector and web cannot disagree.

**Tech Stack:** Node 22, TypeScript, npm workspaces, vitest, `pg` (production) and `@electric-sql/pglite` (tests), Next.js (App Router), `fengari` (runs Lua inside vitest), Lua 5.1 addon for interface `16001`, PowerShell 5.1.

**Spec:** `docs/superpowers/specs/2026-12-22-auction-tracker-design.md`

## Global Constraints

- Region `eu`, ruleset `1` (PvP), Horde house only. Region, ruleset and house ID are configuration (`REGION`, `RULESET_ID`, `HOUSE_ID`), never literals in code.
- Namespace `dynamic-forever-eu`; house index path needs its trailing slash. Both unverified until Task 1.
- Private GitHub repository: aim for one collector run, including checkout and install, under 2.5 minutes. This is a target to measure, not a reason to over-engineer: the user has said that if runs take too long, the repository can be made public instead. Report the measured time and let the user choose.
- Secrets (`BLIZZARD_CLIENT_ID`, `BLIZZARD_CLIENT_SECRET`, `DATABASE_URL`) live only in `.env` (git-ignored), GitHub Actions secrets and Vercel settings.
- Prices are integers in copper. Hour buckets are UTC. Weekly slots are bucketed in `Europe/Paris`, Monday = 0.
- Market price = quantity-weighted mean unit buyout of the cheapest 15% of listed units, at least one unit. Listings without a buyout are ignored.
- Variant items (random suffix or any bonus/variant field) are not stored.
- Gaps are stored as gaps (`NULL`), never interpolated.
- Verdict thresholds: good at `>= +10%` against the 14-day median, bad at `<= -10%`; weekly pattern needs `>= 3` weeks of history and a best-to-worst gap `>= 5%`; "not enough data" under `3` days or when listed in fewer than one third of observed hours.
- Hourly detail kept `30` days (configurable, never below `14`). Daily and rhythm tables kept indefinitely.
- User-facing wording says "listed at", never "sells for". In-game verdicts always carry the data's age.
- Addon folder: `C:\Program Files (x86)\World of Warcraft\_forever_\Interface\AddOns\TribalMarket`.

## Review Focus

1. **The same snapshot processed twice** (manual run plus scheduled run in one hour): rhythm counts and hourly slots must not double. Pinned in Task 4.
2. **Blizzard API fails mid-run** (429, 5xx, timeout, body without `auctions`): nothing partial is written for that house and the run exits non-zero; the next run fills the next hour. Pinned in Tasks 2 and 5.
3. **Daylight-saving switch in `Europe/Paris`**: an hour on the last Sunday of March or October lands in the right weekday-hour slot. Pinned in Task 3.
4. **Zero or missing norm** (new item, median of 0, a single absurd listing): verdict is "not enough data", never a division by zero or `Infinity%`. Pinned in Task 3.
5. **Missing, empty or half-written `Data.lua`**: the addon loads without a Lua error and adds nothing; a failed download leaves the previous file in place. Pinned in Task 8.

## File Structure

```
package.json                     npm workspaces root, scripts
.gitignore  .env.example
packages/core/src/
  config.ts                      thresholds and env-derived settings
  types.ts                       shared types
  parse.ts                       Blizzard JSON -> Listing[]
  reduce.ts                      Listing[] -> per-item ItemPoint
  slots.ts                       UTC hour <-> weekly slot / 3h block
  verdict.ts                     now-vs-norm verdict, best/worst windows
  lua.ts                         AddonRow[] -> Lua source
  db/db.ts                       Db interface + pg and pglite adapters
  db/schema.sql                  tables
  db/write.ts                    collector writes
  db/read.ts                     web reads
packages/core/test/              one test file per source file, fixtures/
collector/src/
  probe.ts                       Task 1 API probe
  blizzard.ts                    OAuth + fetches
  run.ts                         one collection run
.github/workflows/collect.yml    hourly trigger
web/                             Next.js app (app/, components/)
addon/TribalMarket/                     TribalMarket.toc, Format.lua, Core.lua, Data.lua
addon/test/format.test.ts        runs Format.lua in fengari
sync/Sync-TribalMarket.ps1              install addon + download Data.lua
docs/api-notes.md                what the probe found
```

---

### Task 1: Repository scaffold and API probe

**Needs from the user:** a Battle.net API client (https://develop.battle.net/access/clients, "Create Client") with its ID and secret placed in `.env`. Do not paste them into chat.

**Files:**
- Create: `package.json`, `.gitignore`, `.env.example`, `packages/core/package.json`, `packages/core/tsconfig.json`, `collector/package.json`, `collector/tsconfig.json`, `collector/src/probe.ts`, `docs/api-notes.md`, `packages/core/test/fixtures/*.json`

**Interfaces:**
- Produces: `npm run probe` (root script); `docs/api-notes.md`; fixtures `house-index.json`, `house-items.json`, `house-commodities.json`, `house-empty.json`, `item.json`.

- [ ] **Step 1:** `git init`; root `package.json` with `"private": true`, `"workspaces": ["packages/*", "collector", "web"]`, scripts `test` (`vitest run`), `probe` (`tsx --env-file=.env collector/src/probe.ts`). `.gitignore`: `node_modules`, `.env`, `.next`, `probe-out/`. `.env.example` lists `BLIZZARD_CLIENT_ID`, `BLIZZARD_CLIENT_SECRET`, `DATABASE_URL`, `REGION=eu`, `RULESET_ID=1`, `HOUSE_ID=`.
- [ ] **Step 2:** Write `collector/src/probe.ts`. It gets a token (`POST https://oauth.battle.net/token`, `grant_type=client_credentials`, HTTP basic auth), then requests, against `https://eu.api.blizzard.com` with `?namespace=dynamic-forever-eu&locale=en_GB`:
  - `/data/wow/ruleset/1/auctions/`
  - for every house ID in the index: `/data/wow/ruleset/1/auctions/{id}` and `/data/wow/ruleset/1/auctions/{id}/commodities`
  - one item from the first listing: `/data/wow/item/{id}` with `namespace=static-forever-eu`

  For each response print: URL, status, `Last-Modified`, byte size, top-level keys, listing count, and the first 3 listings. Write full bodies to `probe-out/`.
- [ ] **Step 3:** Ask the user to fill `.env`, then run `npm run probe`. Expected: status 200 on the index and on at least one house with a non-zero listing count.
- [ ] **Step 4:** Write `docs/api-notes.md` answering, from the output: exact working paths and namespaces; listing field names for item ID, quantity, unit price, buyout, and any variant fields (`rand`, `seed`, `bonus_lists`, `modifiers` or others); which house ID is Horde (cross-check with the user against one item they can see in the in-game Horde auction house if the API does not label it); whether a neutral house exists; snapshot sizes and the freshness header; item endpoint shape.
- [ ] **Step 5:** Save trimmed fixtures (first 200 listings each, one empty house body) into `packages/core/test/fixtures/`. Set `HOUSE_ID` in `.env.example` comment and `.env`.
- [ ] **Step 6: CHECKPOINT.** If the endpoints 404, return no listings, or the Horde house cannot be identified: stop and report to the user; do nothing further. Otherwise, compare `docs/api-notes.md` with Tasks 2 and 5 and edit those tasks where field names or paths differ. Tell the user what changed.
- [ ] **Step 7:** Commit: `chore: scaffold repo and record API probe findings`.

---

### Task 2: Parse and reduce a snapshot

**Files:**
- Create: `packages/core/src/types.ts`, `packages/core/src/parse.ts`, `packages/core/src/reduce.ts`
- Test: `packages/core/test/parse.test.ts`, `packages/core/test/reduce.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type Listing = { itemId: number; unitPrice: number | null; quantity: number; hasVariant: boolean };
  type ItemPoint = { market: number; low: number; quantity: number; auctions: number };
  function parseSnapshot(body: unknown): Listing[];          // throws SnapshotShapeError on a non-object body
  function reduceListings(listings: Listing[]): Map<number, ItemPoint>;
  ```

- [ ] **Step 1: Write failing parse tests** using the Task 1 fixtures:
  - `house-items.json` -> length equals the fixture's listing count; first listing's `itemId`, `quantity`, `unitPrice` equal the values read by hand from the fixture.
  - `unitPrice` is the per-unit buyout: for a stack listing with a total `buyout`, `unitPrice === Math.round(buyout / quantity)`.
  - a listing with bid only -> `unitPrice === null`.
  - a listing carrying a variant field per `docs/api-notes.md` -> `hasVariant === true`.
  - `house-empty.json` (no `auctions` field) -> `[]`.
  - `parseSnapshot("oops")` and `parseSnapshot(null)` throw `SnapshotShapeError`.
- [ ] **Step 2:** Run `npx vitest run packages/core/test/parse.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `parseSnapshot` in `parse.ts`.
- [ ] **Step 4: Write failing reduce tests:**
  ```ts
  const L = (itemId: number, unitPrice: number | null, quantity: number, hasVariant = false) =>
    ({ itemId, unitPrice, quantity, hasVariant });

  test("market price is the weighted mean of the cheapest 15% of units", () => {
    // 100 units: 10 @ 100, 10 @ 200, 80 @ 1000 -> cheapest 15 units = 10@100 + 5@200
    const p = reduceListings([L(1, 100, 10), L(1, 200, 10), L(1, 1000, 80)]).get(1)!;
    expect(p).toEqual({ market: 133, low: 100, quantity: 100, auctions: 3 });
  });
  test("a single unit is its own market price", () => {
    expect(reduceListings([L(2, 500, 1)]).get(2)!.market).toBe(500);
  });
  test("15% is rounded up to at least one unit", () => {
    // 3 units -> ceil(0.45) = 1 unit -> the cheapest
    expect(reduceListings([L(3, 10, 1), L(3, 90, 2)]).get(3)!.market).toBe(10);
  });
  test("listings without a buyout are ignored entirely", () => {
    expect(reduceListings([L(4, null, 5), L(4, 70, 2)]).get(4)).toEqual({ market: 70, low: 70, quantity: 2, auctions: 1 });
    expect(reduceListings([L(5, null, 5)]).has(5)).toBe(false);
  });
  test("variant listings are dropped", () => {
    expect(reduceListings([L(6, 100, 1, true)]).has(6)).toBe(false);
  });
  ```
- [ ] **Step 5:** Run; expected FAIL. Implement `reduceListings` (units taken = `Math.max(1, Math.ceil(total * 0.15))`, result `Math.round`ed). Run; expected PASS.
- [ ] **Step 6:** Commit: `feat(core): parse and reduce auction snapshots`.

---

### Task 3: Weekly slots, verdict and windows

**Files:**
- Create: `packages/core/src/config.ts`, `packages/core/src/slots.ts`, `packages/core/src/verdict.ts`
- Test: `packages/core/test/slots.test.ts`, `packages/core/test/verdict.test.ts`

**Interfaces:**
- Produces:
  ```ts
  const CONFIG: { goodPct: 0.10; badPct: -0.10; minDays: 3; minListedShare: 1/3;
                  rhythmMinWeeks: 3; rhythmMinSpread: 0.05; rhythmMinSamples: 3;
                  hourlyRetentionDays: 30; normDays: 14; timeZone: "Europe/Paris"; staleHours: 24 };
  function slotOf(utcHour: Date, timeZone?: string): number;        // 0..167, Monday 00:00 local = 0
  function blockOf(slot: number): number;                           // 0..55, 3-hour blocks
  function blockLabel(block: number): { day: "Mon"|"Tue"|"Wed"|"Thu"|"Fri"|"Sat"|"Sun"; startHour: number; endHour: number };
  type NowVerdict = "good" | "bad" | "normal" | "insufficient";
  function nowVerdict(s: { latestMarket: number | null; median14: number | null; daysOfData: number;
                           hoursListed14d: number; hoursObserved14d: number }): { verdict: NowVerdict; pct: number | null };
  function rhythmWindows(r: { ratioSum: number[]; n: number[]; weeksOfData: number }):
    { best: number; worst: number; spread: number } | null;         // best/worst are block indexes
  ```
- Window rule (not derivable from the signature): a slot is valid when `n >= 3`; a block's value is the mean of its valid slots' `ratioSum/n` and the block is valid with `>= 2` valid slots; return `null` when `weeksOfData < 3`, fewer than 28 valid blocks, or `spread = bestValue - worstValue < 0.05`.

- [ ] **Step 1: Write failing slot tests:**
  ```ts
  expect(slotOf(new Date("2026-12-21T00:00:00Z"))).toBe(1);        // Monday 01:00 CET
  expect(slotOf(new Date("2026-12-20T23:00:00Z"))).toBe(0);        // Monday 00:00 CET
  expect(slotOf(new Date("2026-07-06T00:00:00Z"))).toBe(2);        // Monday 02:00 CEST
  expect(slotOf(new Date("2026-03-29T01:00:00Z"))).toBe(6 * 24 + 3); // DST start: 03:00 CEST Sunday
  expect(slotOf(new Date("2026-10-25T00:00:00Z"))).toBe(6 * 24 + 2); // DST end: first 02:00
  expect(slotOf(new Date("2026-10-25T01:00:00Z"))).toBe(6 * 24 + 2); // DST end: second 02:00
  expect(blockOf(167)).toBe(55);
  expect(blockLabel(55)).toEqual({ day: "Sun", startHour: 21, endHour: 24 });
  ```
- [ ] **Step 2:** Run; FAIL. Implement with `Intl.DateTimeFormat` (`timeZone`, `weekday`, `hour`, `hourCycle: "h23"`). Run; PASS.
- [ ] **Step 3: Write failing verdict tests:**
  ```ts
  const base = { daysOfData: 20, hoursListed14d: 300, hoursObserved14d: 336 };
  const good = nowVerdict({ ...base, latestMarket: 1100, median14: 1000 });
  expect(good.verdict).toBe("good");
  expect(good.pct).toBeCloseTo(0.1, 10);
  expect(nowVerdict({ ...base, latestMarket: 1099, median14: 1000 }).verdict).toBe("normal");
  expect(nowVerdict({ ...base, latestMarket: 900, median14: 1000 }).verdict).toBe("bad");
  expect(nowVerdict({ ...base, latestMarket: 5000, median14: 0 })).toEqual({ verdict: "insufficient", pct: null });
  expect(nowVerdict({ ...base, latestMarket: 5000, median14: null }).verdict).toBe("insufficient");
  expect(nowVerdict({ ...base, latestMarket: null, median14: 1000 }).verdict).toBe("insufficient");
  expect(nowVerdict({ ...base, daysOfData: 2, latestMarket: 2000, median14: 1000 }).verdict).toBe("insufficient");
  expect(nowVerdict({ ...base, hoursListed14d: 111, latestMarket: 2000, median14: 1000 }).verdict).toBe("insufficient"); // < 336/3
  ```
- [ ] **Step 4: Write failing window tests:** build `ratioSum`/`n` arrays of length 168 with `n = 4` everywhere and ratio 1.0, except Sunday 18:00-21:00 slots at ratio 1.2 and Tuesday 03:00-06:00 slots at 0.9. Assert `rhythmWindows({..., weeksOfData: 4})` returns `best = blockOf(6*24+18)`, `worst = blockOf(1*24+3)`, `spread` close to `0.3`. Assert `null` for: `weeksOfData: 2`; all ratios 1.0 except one block at 1.04; `n = 2` everywhere; arrays of all zeros.
- [ ] **Step 5:** Run; FAIL. Implement `verdict.ts`. Decide good/bad with integer arithmetic (`latest * 100 >= median * 110`, `latest * 100 <= median * 90`), because `900 / 1000 - 1` is `-0.0999…` in floating point and would miss the `-10%` boundary. Run; PASS.
- [ ] **Step 6:** Commit: `feat(core): weekly slots, verdicts and best/worst windows`.

---

### Task 4: Database schema and writes

**Files:**
- Create: `packages/core/src/db/db.ts`, `packages/core/src/db/schema.sql`, `packages/core/src/db/write.ts`
- Test: `packages/core/test/write.test.ts` (PGlite, in memory)

**Interfaces:**
- Consumes: `ItemPoint` (Task 2), `slotOf`, `CONFIG` (Task 3).
- Produces:
  ```ts
  interface Db { query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
                 tx<T>(fn: (db: Db) => Promise<T>): Promise<T>; }
  function pgDb(connectionString: string): Db & { end(): Promise<void> };
  function pgliteDb(): Promise<Db>;                                  // tests only
  function applySchema(db: Db): Promise<void>;                       // idempotent (IF NOT EXISTS)
  type Kind = "items" | "commodities";
  function getSnapshotMark(db: Db, houseId: number, kind: Kind): Promise<Date | null>;
  function writeHour(db: Db, a: { houseId: number; kind: Kind; hour: Date; lastModified: Date;
                                  points: Map<number, ItemPoint> }): Promise<{ newSlots: number }>;
  function refreshState(db: Db, houseId: number, now: Date): Promise<void>;
  function prune(db: Db, now: Date, retentionDays?: number): Promise<{ deletedDays: number }>;
  function upsertItems(db: Db, items: { id: number; name: string; quality: number; icon: string | null }[]): Promise<void>;
  function unknownItemIds(db: Db, limit: number): Promise<number[]>; // ids in item_state with no item row
  function tableSizes(db: Db): Promise<{ table: string; bytes: number }[]>;
  ```
- Schema (`schema.sql`):
  ```sql
  item(id int PRIMARY KEY, name text NOT NULL, quality smallint NOT NULL, icon text)
  snapshot_mark(house_id int, kind text, last_modified timestamptz NOT NULL, PRIMARY KEY (house_id, kind))
  hour_log(house_id int, hour timestamptz, PRIMARY KEY (house_id, hour))
  price_hourly(item_id int, house_id int, day date, market int[24], low int[24], qty int[24],
               PRIMARY KEY (item_id, house_id, day))               -- day and array index are UTC
  price_daily(item_id int, house_id int, day date, low int, typical int, high int, avg_qty int, samples smallint,
              PRIMARY KEY (item_id, house_id, day))                -- low/typical/high = min/median/max of the day's market values
  rhythm(item_id int, house_id int, ratio_sum real[168], n smallint[168], PRIMARY KEY (item_id, house_id))
  item_state(item_id int, house_id int, latest_market int, latest_low int, latest_qty int, latest_at timestamptz,
             median14 int, days_of_data int, hours_listed_14d int, PRIMARY KEY (item_id, house_id))
  ```
- `writeHour` contract, in one transaction: fill the hour's slot in `price_hourly` **only where it is currently NULL**; for exactly those newly filled items, add `market / median14` to `rhythm` at `slotOf(hour)` using the `median14` already in `item_state` (skip items whose `median14` is NULL or 0 or whose `days_of_data < 3`); recompute those items' `price_daily` row for that day; insert `hour_log`; set `snapshot_mark`. Use bulk statements (`unnest` of arrays), not a statement per item.
- `refreshState`: for every item of the house, from the last 14 days of `price_hourly`: `latest_*` from the newest non-null slot, `median14` = median of non-null market values, `hours_listed_14d` = count of non-null slots, `days_of_data` = days since the item's first `price_daily` row, inclusive.

- [ ] **Step 1: Write failing tests** (each starts with `const db = await pgliteDb(); await applySchema(db)`):
  - `applySchema` twice does not throw.
  - `writeHour` with two items at `2026-12-21T10:00Z` -> `price_hourly.market[11]` holds each market price (Postgres arrays are 1-based), other slots NULL; `newSlots === 2`; `getSnapshotMark` returns the `lastModified` given.
  - **Idempotency:** the same `writeHour` call again -> `newSlots === 0`, hourly values unchanged, and `rhythm.n` for that slot unchanged.
  - A later hour the same day fills a second slot and leaves the first intact; `price_daily.samples === 2`, `low`/`high` are the min/max of the two.
  - Rhythm: seed 4 days of hourly data at market 1000, `refreshState`, then `writeHour` at market 1200 -> `ratio_sum[slot]` close to `1.2` and `n[slot] === 1` at `slotOf(hour) + 1` (1-based). With only 2 days seeded, `rhythm` has no row or `n === 0`.
  - `refreshState`: `median14 === 1000` after the seed; an item listed in 3 of 96 hours has `hours_listed_14d === 3`; an item with no rows in 14 days keeps a row with `latest_market` NULL.
  - `prune(db, now)` deletes `price_hourly` days older than 30 and keeps day 30; `prune(db, now, 5)` clamps to 14.
  - `unknownItemIds` returns ids present in `item_state` and absent from `item`; after `upsertItems` it returns `[]`.
- [ ] **Step 2:** Run `npx vitest run packages/core/test/write.test.ts`; FAIL.
- [ ] **Step 3:** Implement `db.ts` (adapters), `schema.sql`, `write.ts`.
- [ ] **Step 4:** Run; PASS.
- [ ] **Step 5:** Commit: `feat(core): schema and idempotent hourly writes`.

---

### Task 5: Collector run and hourly workflow

**Files:**
- Create: `collector/src/blizzard.ts`, `collector/src/run.ts`, `.github/workflows/collect.yml`
- Test: `collector/test/run.test.ts`, `collector/test/blizzard.test.ts`

**Interfaces:**
- Consumes: `parseSnapshot`, `reduceListings`, `Db`, `getSnapshotMark`, `writeHour`, `refreshState`, `prune`, `unknownItemIds`, `upsertItems`, `tableSizes`.
- Produces:
  ```ts
  type Api = {
    fetchSnapshot(houseId: number, kind: Kind, ifModifiedSince: Date | null):
      Promise<{ status: "unchanged" } | { status: "ok"; lastModified: Date; body: unknown }>;
    fetchItem(id: number): Promise<{ id: number; name: string; quality: number; icon: string | null } | null>;
  };
  function createApi(env: { clientId: string; clientSecret: string; region: string; rulesetId: number }, fetchImpl?: typeof fetch): Promise<Api>;
  function collectOnce(db: Db, api: Api, opts: { houseId: number; now: Date }):
    Promise<{ items: "written" | "unchanged"; commodities: "written" | "unchanged"; newSlots: number; namesFetched: number }>;
  ```
- `fetchSnapshot`: sends `If-Modified-Since`; 304 -> `unchanged`; retries 429 and 5xx up to 3 times with 2s, 4s, 8s waits; 30s timeout per request; any other failure throws. `quality` is mapped to a number 0..5 from the item endpoint's quality field per `docs/api-notes.md`.
- `collectOnce`: for each kind, skip when `lastModified <= getSnapshotMark`; hour = `lastModified` truncated to the UTC hour; items and commodities fetched in parallel; then `refreshState`, `prune`, then names for up to 50 `unknownItemIds` per run (a failed name fetch is skipped, not fatal). A thrown fetch or `SnapshotShapeError` for one kind propagates after the other kind has been written.
- `run.ts` main: reads env, `applySchema`, `collectOnce`, logs the result and `tableSizes`, exits 1 on error.

- [ ] **Step 1: Write failing `blizzard.test.ts`** with a stub `fetchImpl`: token request uses basic auth and `grant_type=client_credentials`; snapshot URL equals the path recorded in `docs/api-notes.md`; 304 -> `unchanged`; `503, 503, 200` -> `ok` after two retries (fake timers); four 503s -> throws; `Last-Modified` header parsed into `lastModified`.
- [ ] **Step 2: Write failing `run.test.ts`** with PGlite and a fake `Api` built from the Task 1 fixtures:
  - first run -> both kinds `written`, `newSlots > 0`, `item` table gains names.
  - second run with the same `lastModified` -> both `unchanged`, `newSlots === 0`, row counts identical.
  - `fetchSnapshot` throwing for `commodities` -> `collectOnce` rejects, and `items` rows from the same run are present.
  - empty-house body (no `auctions`) -> `written` with `newSlots === 0`, no throw.
  - `fetchItem` returning `null` -> run still resolves; `namesFetched === 0`.
- [ ] **Step 3:** Run `npx vitest run collector`; FAIL. Implement `blizzard.ts` and `run.ts`. Run; PASS.
- [ ] **Step 4:** Write `.github/workflows/collect.yml`: triggers `schedule: cron "7 * * * *"` and `workflow_dispatch`; `concurrency: collect` with `cancel-in-progress: false`; `timeout-minutes: 5`; steps: checkout, `actions/setup-node` (Node 22, `cache: npm`), `npm ci --workspace collector --workspace packages/core --include-workspace-root`, `npx tsx collector/src/run.ts` with the three secrets plus `REGION`, `RULESET_ID`, `HOUSE_ID` from repository variables. GitHub's 60-day pause of idle schedules is documented for public repositories; confirm in the current GitHub docs that it does not apply to private ones, and if it does, add a monthly keep-alive step.
- [ ] **Step 5:** Run locally against the real API and a scratch database: `npx tsx --env-file=.env collector/src/run.ts`. Expected: logs `items: written`, a non-zero `newSlots`, wall time printed; a second run logs `unchanged`.
- [ ] **Step 6:** Commit: `feat(collector): hourly collection run and workflow`.

---

### Task 6: Go live with collection

History cannot be backfilled, so collection starts before the dashboard exists. These steps need the user: each creates an account-level resource.

- [ ] **Step 1:** Ask the user to create a Neon project (free tier, EU region) and put its pooled connection string in `.env` as `DATABASE_URL`. Run `npx tsx --env-file=.env collector/src/run.ts`. Expected: tables created, first hour written.
- [ ] **Step 2:** With the user's go-ahead, create the private GitHub repository and push (`gh repo create <name> --private --source . --push`).
- [ ] **Step 3:** Ask the user to set Actions secrets `BLIZZARD_CLIENT_ID`, `BLIZZARD_CLIENT_SECRET`, `DATABASE_URL` (`gh secret set <NAME>` prompts for the value without echoing it). Set variables: `gh variable set REGION --body eu`, `RULESET_ID --body 1`, `HOUSE_ID --body <id>`.
- [ ] **Step 4:** `gh workflow run collect.yml`, then `gh run watch`. Expected: success in under 2.5 minutes total. If slower, record the step timings and ask the user whether to speed it up or make the repository public; collection continues either way.
- [ ] **Step 5:** After the next scheduled run, confirm in the log that it started without a manual trigger and wrote a new hour.

---

### Task 7: Lua data file and dashboard

**Files:**
- Create: `packages/core/src/db/read.ts`, `packages/core/src/lua.ts`, `web/` (Next.js App Router): `app/page.tsx`, `app/item/[id]/page.tsx`, `app/api/addon-data/route.ts`, `app/api/items/route.ts`, `components/PriceChart.tsx`, `components/RhythmHeatmap.tsx`, `components/Watchlist.tsx`, `components/VerdictBadge.tsx`, `lib/db.ts`, `lib/format.ts`
- Test: `packages/core/test/read.test.ts`, `packages/core/test/lua.test.ts`, `web/lib/format.test.ts`

**Interfaces:**
- Consumes: `Db`, `nowVerdict`, `rhythmWindows`, `blockLabel`, `CONFIG`.
- Produces:
  ```ts
  type ItemSummary = { id: number; name: string | null; quality: number | null; icon: string | null;
                       latestMarket: number | null; latestLow: number | null; latestQty: number | null; latestAt: Date | null;
                       median14: number | null; daysOfData: number; hoursListed14d: number };
  type HouseInfo = { firstHour: Date | null; lastHour: Date | null; hoursObserved14d: number; weeksOfData: number };
  function getHouseInfo(db: Db, houseId: number, now: Date): Promise<HouseInfo>;
  function searchItems(db: Db, houseId: number, q: string, limit: number): Promise<ItemSummary[]>;
  function getItemStates(db: Db, houseId: number, ids: number[]): Promise<ItemSummary[]>;
  function getMovers(db: Db, houseId: number, limit: number): Promise<ItemSummary[]>;   // largest |pct|, sufficient data only
  function getItemDetail(db: Db, houseId: number, id: number, now: Date): Promise<{
    summary: ItemSummary;
    hourly: { t: number; market: number | null; low: number | null; qty: number | null }[];   // every hour of the window, gaps as null
    daily: { day: string; low: number; typical: number; high: number; avgQty: number }[];
    rhythm: { ratioSum: number[]; n: number[] } | null } | null>;
  type AddonRow = { id: number; market: number; median: number; best: number | null; worst: number | null };
  function getAddonRows(db: Db, houseId: number, now: Date): Promise<AddonRow[]>;       // only items whose verdict is not "insufficient"
  function renderAddonData(rows: AddonRow[], meta: { generatedAt: number; snapshotAt: number; houseId: number }): string;
  function formatMoney(copper: number): string;        // "84g 20s", "3s 5c", "12c"; zero parts omitted, at most two parts
  function formatPct(pct: number): string;             // "+18%", "-7%", "0%"
  ```
- Lua file format (the addon in Task 8 depends on it exactly):
  ```lua
  TribalMarket_Data = {
    generatedAt = 1798000000, snapshotAt = 1797998400, houseId = 2,
    good = 0.10, bad = -0.10, staleHours = 24,
    items = {
      [13468] = { m = 842000, n = 713000, b = 54, w = 9 },
      [2589] = { m = 310, n = 300 },
    },
  }
  ```
  `m` market, `n` 14-day median, `b`/`w` best/worst block index (omitted when there is no clear pattern). Times are Unix seconds.

- [ ] **Step 1: Write failing `read.test.ts`** (PGlite, seeded through `writeHour`/`refreshState`): `searchItems("lotus")` matches case-insensitively and returns at most `limit`; an item with no `item` row comes back with `name: null`; `getItemDetail` returns one `hourly` entry per hour of the window with `null` for missing hours; `getItemDetail` of an unknown id is `null`; `getAddonRows` omits an item with 2 days of data; `getMovers` orders by absolute percentage.
- [ ] **Step 2: Write failing `lua.test.ts`:** load the output of `renderAddonData` in `fengari` and read back `TribalMarket_Data.items[13468].m === 842000`, `.b === 54`, `TribalMarket_Data.items[2589].b === nil`, `TribalMarket_Data.good === 0.10`; an empty row list still yields a table with `items = {}`.
- [ ] **Step 3: Write failing `format.test.ts`:** `formatMoney(842000) === "84g 20s"`, `formatMoney(305) === "3s 5c"`, `formatMoney(12) === "12c"`, `formatMoney(10000) === "1g"`, `formatMoney(0) === "0c"`; `formatPct(0.184) === "+18%"`, `formatPct(-0.07) === "-7%"`.
- [ ] **Step 4:** Run; FAIL. Implement `read.ts`, `lua.ts`, `web/lib/format.ts`. Run; PASS.
- [ ] **Step 5:** Scaffold `web` with `create-next-app` (TypeScript, App Router, no src dir), add the workspace dependency on `packages/core`, and `lib/db.ts` exporting one shared `pgDb(process.env.DATABASE_URL)`.
- [ ] **Step 6:** `app/api/addon-data/route.ts`: `GET` returns `renderAddonData(...)` as `text/plain; charset=utf-8` with `Cache-Control: public, s-maxage=3600`. `app/api/items/route.ts`: `GET ?q=` -> `searchItems` (limit 20); `GET ?ids=1,2,3` -> `getItemStates` (at most 200 ids; non-numeric ids ignored).
- [ ] **Step 7:** Home page (`app/page.tsx`): search box; watchlist (ids in `localStorage` key `tribal-market.watchlist`, rows fetched from `/api/items?ids=`) showing name, "listed at" price, percentage against norm, verdict badge; "biggest movers" from `getMovers(…, 20)`; a footer line stating the data's age and how many days of history exist (from `getHouseInfo`). Items without a name show as `Item #<id>`.
- [ ] **Step 8:** Item page (`app/item/[id]/page.tsx`), following the sketch in the spec: header with verdict line `Listed at 84g 20s (+18% vs 14-day norm)` and badge text exactly `GOOD TIME TO SELL`, `BAD TIME TO SELL`, `NORMAL` or `NOT ENOUGH DATA`; rhythm sentence `Usually highest: Sun 18:00-21:00 · lowest: Tue 03:00-06:00` or `No clear weekly pattern yet`; hourly price chart with quantity (gaps drawn as gaps); long daily chart; 7 x 8 heatmap of 3-hour blocks, blank where a block is not valid; add/remove watchlist button. A note under the header: "Prices are listings, not completed sales. Times are EU server time." Unknown id -> `notFound()`. No faction switch (Horde only).
- [ ] **Step 9:** Run `npm run dev -w web` with `.env` and check both pages against real data in the browser; fix what is wrong.
- [ ] **Step 10:** Commit: `feat(web): dashboard and addon data endpoint`.
- [ ] **Step 11:** With the user: import the repository in Vercel (root directory `web`), set `DATABASE_URL` and `HOUSE_ID`, deploy. Confirm `/` and `/api/addon-data` respond on the deployed URL.

---

### Task 8: Addon and sync script

**Files:**
- Create: `addon/TribalMarket/TribalMarket.toc`, `addon/TribalMarket/Data.lua`, `addon/TribalMarket/Format.lua`, `addon/TribalMarket/Core.lua`, `sync/Sync-TribalMarket.ps1`
- Test: `addon/test/format.test.ts` (runs `Format.lua` in `fengari`)

**Interfaces:**
- Consumes: the Lua file format from Task 7; the deployed `/api/addon-data` URL.
- Produces:
  - `TribalMarket.toc`: `## Interface: 16001`, `## Title: Tribal Market`, files in order `Data.lua`, `Format.lua`, `Core.lua`. Shipped `Data.lua` is `TribalMarket_Data = nil`.
  - `Format.lua` defines global table `TribalMarket_Format` with pure functions (no WoW API calls):
    ```lua
    TribalMarket_Format.Money(copper)                 -- "84g 20s"; same rules as formatMoney
    TribalMarket_Format.BlockLabel(block)             -- "Sun 18-21"
    TribalMarket_Format.Age(nowSeconds, thenSeconds)  -- "3h old", "45m old", "2d old"
    TribalMarket_Format.Lines(data, itemId, nowSeconds)  -- returns line1, line2 or nil
    ```
  - `Lines` output, exact copy:
    - fresh data, item present: `AH: 84g 20s  (+18% vs norm)  good time to sell` and `Peaks Sun 18-21, dips Tue 03-06  · data 3h old`; without `b`/`w` the second line is `No clear weekly pattern  · data 3h old`. Verdict words: `good time to sell`, `bad time to sell`, `normal`.
    - data older than `staleHours`: single line `AH data is 2d old. Run the sync script.` and no verdict.
    - `data` nil, `data.items` nil, or item absent: `nil`.
  - `Sync-TribalMarket.ps1` parameters: `-Url` (mandatory first time, then remembered in `%LOCALAPPDATA%\TribalMarket\config.json`), `-WowPath` (default `C:\Program Files (x86)\World of Warcraft\_forever_`), `-Register` (creates a Task Scheduler task "Tribal Market sync" at logon), `-Unregister`.

- [ ] **Step 1: Write failing `format.test.ts`:** load `Format.lua` into fengari, then assert the exact strings above for: a good item with pattern, a bad item (`m = 600, n = 1000` -> `-40%`), a normal item without pattern, stale data (`snapshotAt` 49h before now -> `2d old`), `data = nil`, `data.items = nil`, missing item, and an item with `n = 0` (returns `nil`). `Money(842000) == "84g 20s"`, `Age(now, now - 2700) == "45m old"`.
- [ ] **Step 2:** Run `npx vitest run addon`; FAIL. Implement `Format.lua`. Run; PASS.
- [ ] **Step 3:** Write `Core.lua`. Before writing the hook, read how the installed Auctionator adds tooltip lines on this client (`C:\Program Files (x86)\World of Warcraft\_forever_\Interface\AddOns\Auctionator`, search for `TooltipDataProcessor` and `OnTooltipSetItem`) and use the same mechanism for interface 16001. For each item tooltip: resolve the item ID, call `TribalMarket_Format.Lines(TribalMarket_Data, id, GetServerTime())`, add the returned lines. Wrap the call in `pcall` so a bad data file never raises a Lua error. Slash command `/tribalmarket (alias /tm)` prints item count and data age, or `Tribal Market: no data yet. Run the sync script.`
- [ ] **Step 4:** Write `Sync-TribalMarket.ps1`: fail with a clear message when `-WowPath` does not exist; copy `addon\TribalMarket\*` except `Data.lua` into `<WowPath>\Interface\AddOns\TribalMarket`; download `-Url` to `Data.lua.tmp`; accept it only when the request succeeded and the content starts with `TribalMarket_Data = {`; then replace `Data.lua` with a rename; otherwise delete the temp file, leave the old `Data.lua`, and exit 1. Print the number of bytes written.
- [ ] **Step 5:** Verify the script: run it with the deployed URL -> `Data.lua` exists in the addon folder and starts with `TribalMarket_Data = {`. Run it with `-Url https://example.invalid/x` -> exit code 1 and `Data.lua` unchanged (compare hash before and after).
- [ ] **Step 6:** Ask the user to log in (or `/reload`), hover a commonly traded item, run `/tribalmarket (alias /tm)`, and report what they see. Then temporarily empty `Data.lua` and `/reload`: no Lua error, no tooltip lines. Fix what is wrong.
- [ ] **Step 7:** Commit: `feat(addon): tooltip verdicts and sync script`.

---

### Task 9: Measure and tune (after three days of collection)

- [ ] **Step 1:** Read `tableSizes` from the latest workflow log and the Neon dashboard. Project one year: hourly table at its 30-day steady state, plus 365 days of `price_daily`, plus `rhythm`.
- [ ] **Step 2:** If the projection exceeds 0.4 GB, apply the spec's levers in order, each as its own tested change: (1) `price_daily` and `rhythm` only for items listed in at least a quarter of the hours in the last 14 days; (2) roll `price_daily` older than 180 days up to weekly; (3) reduce `hourlyRetentionDays` towards 14.
- [ ] **Step 3:** Read the last 48 workflow run durations (`gh run list --workflow collect.yml --limit 48 --json durationMs,conclusion`). If the average is over 2.5 minutes, or any run failed, report to the user with the numbers.
- [ ] **Step 4:** State the actual retention on the dashboard footer and report the measurements to the user.
