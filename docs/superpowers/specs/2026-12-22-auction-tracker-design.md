# WoW Forever auction tracker: design

Date: 2026-12-22
Status: awaiting approval

## Intent

Record auction house prices for WoW Forever (EU, PvP ruleset) around the
clock, build a history, and use it to tell the player whether now is a
good or bad time to sell a given item, and which weekday/hour an item
tends to be expensive or cheap. The answer must be visible both outside
the game (a web page with charts) and inside it (item tooltips).

It must keep collecting while the player's PC is off.

## Goals

- Hourly price history for every item listed in the EU PvP **Horde**
  auction house. (User's decision: Horde only. Keep the house as
  configuration so Alliance can be added later; if a neutral house
  exists and is small, the builder may include it.)
- Per item: how the current price compares with its recent norm, and its
  weekly rhythm (weekday x hour).
- A web dashboard with charts, reachable from any device.
- An in-game addon that shows the same verdict in item tooltips.
- Runs at zero monthly cost.

## Non-goals (v1)

- Other regions or rulesets. (Keep region and ruleset as configuration,
  not hard-coded, so adding one later is cheap.)
- Estimating actual sales or sale volume. The API shows listings only; a
  vanished auction may have sold, expired or been cancelled.
- Scanning the auction house from inside the game.
- Posting, cancelling or undercutting automation.
- User accounts or login on the dashboard.
- Alerts or notifications.

## Anti-goals

- A verdict that sounds confident on thin data. With too little history
  the tool must say "not enough data", not guess.
- Presenting listing prices as sale prices. Wording says "listed at".
- In-game data shown without its age. The addon only sees what was
  downloaded before login, so every tooltip verdict carries "as of Xh ago".

## Constraints

- **Addons have no network access.** In-game data comes from a Lua file
  on disk, written by a script on the PC, loaded at login or /reload.
- **Forever is realmless.** Markets are per region, ruleset and faction.
  The API (community-documented, not in Blizzard's official docs) is
  reported as:
  - namespace `dynamic-forever-eu`
  - `/data/wow/ruleset/{id}/auctions/` (index of houses; trailing slash required)
  - `/data/wow/ruleset/{id}/auctions/{houseId}` (item auctions)
  - `/data/wow/ruleset/{id}/auctions/{houseId}/commodities`
  - ruleset 1 = PvP; the index reportedly lists 15 house IDs, some empty
    (no `auctions` field), and it is unsettled which IDs are which
    faction and whether data differs per ruleset.
  - snapshots refresh about hourly.
  **None of this is verified.** See "First step" below.
- **Vercel free plan** runs scheduled jobs at most once a day, so the
  hourly trigger cannot live there.
- **Free database tier** (Neon Postgres, about 0.5 GB). Storage is the
  tightest budget in the system.
- **GitHub Actions**: scheduled runs can start 5 to 15 minutes late
  (acceptable); schedules are paused after 60 days without repository
  activity; private repositories get 2,000 free minutes a month, so an
  hourly job must stay well under about 2.5 minutes a run, or the
  repository must be public.
- The player supplies a Battle.net API client ID and secret. Secrets
  live only in GitHub Actions and Vercel settings, never in the repo.

## Approaches

Considered for where the hourly collection runs:

1. **Vercel + GitHub Actions (chosen by the user).** Actions triggers and
   runs the collector hourly; data in hosted Postgres; dashboard on
   Vercel free. Costs nothing; three services to connect; runs can start
   a few minutes late.
2. **Vercel Pro only.** Vercel cron triggers a function. About $20 a
   month, paid mostly for the cron, and a large snapshot pushes against
   function time and memory limits.
3. **Small VPS.** Cron, SQLite and the web page on one box. About EUR 4 a
   month, simplest to reason about, but a server to keep patched.

The user picked 1.

## Architecture

One repository, four parts:

```
collector/   TypeScript script, run hourly by a GitHub Actions workflow
web/         Next.js app on Vercel: dashboard + data endpoint for the addon
addon/       WoW addon (Lua), tooltip lines
sync/        PowerShell script on the player's PC: downloads the addon data file
```

```
Blizzard API --hourly--> collector (GitHub Actions) --> Postgres (Neon)
                                                           |
                              web (Vercel) <---------------+
                               |        \
                        browser charts   /api/addon-data  --sync script--> addon/Data.lua --> tooltips
```

Language and platform choices (TypeScript, Next.js, Neon, PowerShell)
are the designer's calls, not the user's.

### First step: probe the API

Before anything else, a small script that authenticates (OAuth client
credentials) and prints the house index and a sample of one house's
item and commodity data for ruleset 1 in EU. It settles: exact paths,
response shape, which house IDs are Horde/Alliance/neutral, snapshot
size, the freshness header, and where item names come from (presumably
a `static-forever-eu` item endpoint). If reality differs from the
constraints above, the collector follows reality and this document is
updated. Save one real response per endpoint as test fixtures (trimmed,
and kept out of the repo if it is public and they are large).

The plan is therefore two-stage: the probe, then a checkpoint where the
rest of the plan is confirmed or revised against real responses. If the
endpoints do not exist, return no data, or cannot be split by faction,
work stops there and the question goes back to the user; there is no
silent fallback. (Designer's call.)

### What counts as one item

Records are keyed by item ID. Items that come in variants under one ID
(random-suffix gear such as "of the Monkey", or any bonus/variant field
the probe reveals) are excluded in v1: they are not stored and get no
verdict. Blending variants gives meaningless prices, and timing matters
most for materials and consumables, which have no variants. (Designer's
call; adding variants later means a wider key, so it is a deliberate v2
decision, not a tweak.)

### Collector

Each run, for every non-empty PvP house in EU:

1. Fetch item auctions and commodities. Skip a house whose snapshot has
   not changed since the last stored one (Last-Modified or equivalent).
2. Reduce to one record per item per house:
   - **market price**: quantity-weighted mean unit buyout of the cheapest
     15% of listed units (at least one unit). Auctions without a buyout
     are ignored. (Designer's call: the single lowest listing is too easy
     to distort, and the median is dragged up by overpriced listings
     nobody buys.)
   - **lowest buyout**
   - **quantity listed** and **number of auctions**
3. Store, update the summaries below, prune old detail.
4. Fetch name, quality and icon for item IDs not seen before.

A failed run must not corrupt anything: the next run simply fills the
next hour. Gaps are stored as gaps, never interpolated.

### Data

- **Hourly detail**: per item, house, hour. Kept for a limited window,
  default 30 days, configurable. Stored compactly (for example one row
  per item/house/day holding 24 slots) because row-per-hour will not fit
  the free tier.
- **Daily summary**: per item, house, day: low, typical and high market
  price, average quantity. Kept indefinitely.
- **Weekly rhythm**: per item, house, and each of the 168 weekday-hour
  slots: the running average of (that hour's market price / the item's
  trailing 14-day median), and the number of samples. Kept indefinitely.
  Slots are bucketed in EU server time (CET/CEST), configurable.
- **Items**: id, name, quality, icon.

The builder must measure real row counts and sizes in the first days
and tune retention so the database stays inside the free tier for at
least a year. Everything is unlikely to fit as first written, so when
space runs short, give things up in this order (designer's call):

1. Long-term tables (daily, rhythm) keep only actively traded items:
   those listed in at least a quarter of the hours in the last 14 days.
2. Daily summaries older than 180 days are rolled up to weekly.
3. The hourly window shrinks from 30 days towards 14, never below.

The weekly rhythm table is never sacrificed; it is small and is the
point of the tool. The dashboard states the retention it actually has.

### Verdicts

For an item in a house:

- **Now vs norm**: latest market price against the 14-day median.
  - at least 10% above: "good time to sell"
  - at least 10% below: "bad time to sell"
  - otherwise: "normal"
- **Rhythm**: best and worst windows of the week from the weekly rhythm.
  Shown only when there are at least 3 weeks of history and the gap
  between best and worst windows is at least 5%; otherwise "no clear
  weekly pattern".
- Fewer than 3 days of data, or an item listed in fewer than about a
  third of recent hours: "not enough data".

Thresholds are configuration. All of these numbers are the designer's
starting values, expected to be tuned once real data exists.

### Web dashboard

- **Home**: search by item name; the player's watchlist with current
  price, % against norm and verdict; biggest movers against norm.
- **Item page**: hourly price chart (last 30 days) with quantity; long
  daily chart; weekday x hour heatmap; verdict and best/worst windows in
  words; faction switch.
- Watchlist lives in the browser (local storage); no accounts.
- The page is public by URL. It holds only public game data.

Rough item page:

```
Black Lotus                      [Horde | Alliance]
Listed at 84g 20s  (+18% vs 14-day norm)   GOOD TIME TO SELL
Usually highest: Sun 19:00-22:00   lowest: Tue 03:00-08:00

[ price, last 30 days, hourly  ~~~~/\~~~/\~~ ]
[ quantity listed              ▂▃▅▃▂▂▃▆▃▂   ]

        00  03  06  09  12  15  18  21
  Mon   ░░  ░░  ░░  ▒▒  ▒▒  ▒▒  ▓▓  ▓▓
  Tue   ░░  ░░  ░░  ▒▒  ▒▒  ▒▒  ▓▓  ▒▒
  ...
  Sun   ▒▒  ░░  ░░  ▒▒  ▓▓  ▓▓  ██  ██
```

### Addon data endpoint and sync

- `web` serves a generated Lua file: for each house and each item with
  enough data, the current market price, 14-day median, best and worst
  window, and the snapshot time. Cached; regenerated at most hourly.
- `sync` is a PowerShell script that downloads that file into the
  addon's folder. The WoW install path is a setting, defaulting to
  `C:\Program Files (x86)\World of Warcraft\_forever_`. It can be run by hand or registered to
  run at Windows login. It writes to a temp file and renames, so a
  failed download never leaves a broken data file.

### Addon

- Adds lines to item tooltips (bags, auction house, links):

  ```
  AH: 84g 20s  (+18% vs norm)  good time to sell
  Peaks Sun 19-22, dips Tue 03-08   · data 3h old
  ```

- Picks the house from the character's faction.
- No data for an item: adds nothing. Data older than 24h: says so
  plainly instead of giving a verdict.
- A slash command shows data age and item count.
- The Forever client is installed on the user's PC at
  `C:\Program Files (x86)\World of Warcraft\_forever_`, so addons go in
  `_forever_\Interface\AddOns` and the addon can be tested in the game.
  Installed addons there target interface `16001` for Forever (for
  example `BigWigs_Forever.toc`). Auctionator is installed and supports
  16001; read how it hooks item tooltips on this client rather than
  guessing the tooltip API.

## Testing

- Collector reduction (market price, quantities) against the saved real
  responses, including a house with no `auctions` field.
- Verdict and weekly-rhythm maths with hand-built series, including the
  thin-data cases.
- Lua file generation: output parses and round-trips sample values.
- Addon and sync script are checked by hand in the game.

## Left to the builder

- Database schema details, chart library, page styling.
- How the workflow stays alive past GitHub's 60-day inactivity pause.
- Exact retention numbers after measuring.
- Addon name and folder layout.

## Open calls for the user to check

- Collecting **all Horde items** (minus variant gear), with the watchlist
  only deciding what the dashboard highlights (history cannot be
  backfilled).
- The verdict thresholds (10% / 5% / 3 weeks) as starting values.
- Dashboard is public by URL, no login.
- Times shown in EU server time.

## Decided by the user

- Horde only.
- Vercel + GitHub Actions.
- **Private GitHub repository.** The hourly collector run, including
  checkout and dependency install, must therefore stay under about 2.5
  minutes (2,000 free minutes a month over roughly 730 runs). Design for
  it: cached dependencies, parallel fetches, bulk writes, skip unchanged
  snapshots early. The builder measures run time in the first days; if
  it cannot be met, that goes back to the user, who has said the
  repository can then be made public instead.
