# Crafts: profitable recipes and when to buy and sell

Date: 2026-12-22. Extends the auction tracker (`2026-12-22-auction-tracker-design.md`).

## Intent

The user plays WoW Forever (EU, PvP, Horde) and wants to earn gold with their characters' professions. Today the
dashboard says whether *one item* is at a good or bad price. It does not say which *crafts* pay: what the ingredients
cost, what the product sells for, and on which days to buy the one and sell the other ("buy herbs on Monday, sell
potions on Wednesday").

## Goals

1. A **Crafts** page that lists every recipe of the professions the user selects, with ingredient cost, sale value
   after the auction house cut, and profit per craft.
2. Recipes the user's character **knows** are easy to tell apart from the ones it does not, without ticking them by
   hand: the addon reads them in game and the user pastes one code into the site.
3. For each recipe, the **best time to buy** the ingredients and the **best time to sell** the product, once the
   weekly pattern exists (three weeks of history, as on the item page).

## Non-goals

- No accounts, logins or server-side storage of who knows what. Like the watchlist, selections live in the browser.
- No crafting queue, shopping list, or in-game crafting UI. The user already runs Mastercraft for that.
- No profit shown in the game tooltip in this round.
- No multi-step crafts (crafting an ingredient yourself to make another product). Each recipe is priced from the
  auction house or a vendor only.
- Enchanting recipes that produce no item are left out: there is nothing to sell on the auction house.
- No sales-volume estimate. Prices are listings, not completed sales, as the dashboard footer already states.

## Anti-goals

- A profit figure that looks precise but is built on a missing or stale price. A recipe with an ingredient or product
  that has no usable price must say so instead of showing a number.
- Timing advice before the data supports it. Under three weeks of history the page says the pattern is not known yet.
- Anything that needs the user's PC to be on, beyond the one-time copy and paste of the recipe code.

## Constraints

- Same stack and hosting as the tracker: GitHub Actions collector, Neon Postgres, Next.js on Vercel, Lua 5.1 addon
  (interface 16001), tests with vitest, PGlite and fengari.
- Blizzard's Game Data API is the only data source. Verified on 2026-12-22 in namespace `static-forever-eu`:
  - `/data/wow/profession/index` lists 12 real professions (plus a "Test Profession [DNT]" to ignore).
  - `/data/wow/profession/{id}` gives skill tiers; `/data/wow/profession/{id}/skill-tier/{tier}` gives categories of
    recipes (Alchemy: 196).
  - `/data/wow/recipe/{id}` gives `crafted_item.id`, `crafted_quantity` and `reagents[]` (`reagent.id`, `quantity`).
    Example: Elixir of Minor Strength (item 2454) = 1 Earthroot (2449) + 1 Silverleaf (765) + 1 Empty Vial (3371).
- About a third of the new Forever items are missing from Blizzard's item catalogue. A recipe may reference one;
  it is then shown by item number, as the rest of the site does.
- I cannot run the game. Everything in the addon that touches the game's functions is verified by the user in game.
- The in-game recipe list uses the classic profession functions on this client (the installed Mastercraft addon reads
  it with `GetTradeSkillLine`, `GetNumTradeSkills`, `GetTradeSkillInfo`, `GetTradeSkillItemLink`, on the
  `TRADE_SKILL_SHOW` event). That list contains only recipes the character has learned.

## Approaches

How the site learns which recipes the character knows:

- **A. Tick by hand on the site.** Certain to work; tedious for ~200 recipes per profession, per browser.
- **B. The addon reads them in game; the user pastes a code into the site.** Accurate and quick; the game-facing part
  can only be tested by the user.
- **C. Enter a skill level; dim recipes above it.** Almost free, but wrong for exactly the bought or dropped recipes
  that tend to be the profitable ones.

**Chosen by the user: B.** Every recipe of the selected professions is shown; known ones are marked.

My call, not something the user asked for: each recipe row also has a small "known" toggle, so a wrong or missing
entry can be corrected without another paste. It is the escape hatch if the in-game read misbehaves.

## Design

### Data (collector and database)

- New tables: `recipe` (id, profession id, profession name, name, crafted item id, crafted quantity) and
  `recipe_reagent` (recipe id, item id, quantity). Crafted quantity: the single value Blizzard gives, or the mean of
  min and max when it gives a range.
- New column `item.vendor_price` (copper, nullable), from the item endpoint's `purchase_price`, stored whenever an
  item is fetched. **Correction after checking the API (2026-12-22):** Blizzard returns a `purchase_price` for every
  item, including ones no vendor sells (Earthroot: 80c), and has no "sold by a vendor" flag. So the vendor price is
  only *used* for a short curated list of vendor-sold crafting ingredients (vials, threads, dyes, flux, coal, spices,
  and the like; ids and names verified against the API), kept as a constant in `packages/core`. Listed items of
  that list get their vendor price backfilled once.
- A recipe sync in the collector: walks profession index → tiers → recipes and upserts both tables. Recipes change
  only with game patches, so a full pass is started when the tables are empty and otherwise at most once every 7
  days. It is separate from the price write and its failure never fails the hourly collection (same rule as the name
  stage). The hourly job has a 5-minute limit, so the sync is **bounded per run and resumes on the next run** (like
  the 500-names-per-run cap) until the pass is complete.
- A recipe without a `crafted_item` is skipped: not stored, not shown.
- The "Test Profession [DNT]" entry is skipped.
- Ingredient and product item ids are added to the set of ids the name stage resolves (today it draws only from
  items seen on the auction house), so vendor-only ingredients still get a name and a vendor price.

### Profit rule (pure function in `packages/core`, integer copper)

For one craft:

- **Ingredient unit price**: for an item on the vendor list, its vendor price (or its market price when it is
  currently listed for less); for any other item, its current market price (`latest_market`, the mean of the
  cheapest 15% of units, which is what buying a batch actually costs) if it is currently listed; else unknown.
  "Currently listed" is the item page's rule (`isCurrentlyListed`) with the same house anchor for every item in the
  response.
- **Cost** = Σ quantity × unit price. Unknown if any ingredient is unknown.
- **Sale value** = floor(product lowest buyout (`latest_low`) × crafted quantity × 0.95). The lowest buyout is used
  because a new listing has to match or undercut it to sell; it keeps the profit on the cautious side. The 5% is the
  auction house cut and is a named constant. Unknown if the product is not currently listed.
- **Thin market** (added 2026-12-23): when fewer than 3 units of the product are currently listed
  (`latest_qty`, a named constant), the craft is flagged and the sale value cell says "only N listed". The numbers
  and the sort order do not change: a lone listing can be an asking price nobody pays (Dark Iron Pulverizer showed
  1,207g against a 77g cost), but it can also be a real price for rare gear, and without sales data the two cannot
  be told apart.
- Products that only exist as variants (random-suffix gear) are never "listed" for the tracker, which ignores
  variant listings; such recipes show "Product not listed". Accepted for this round.
- **Profit** = sale value − cost; **margin** = profit ÷ cost. Both unknown if either side is.
- Each ingredient line records where its price came from (auction or vendor) so the page can show it.
- When the whole house is stale (collection stopped), no profit is shown at all, as elsewhere.

### Timing

- Uses the existing weekly pattern per item (56 three-hour blocks, Europe/Paris, at least three weeks of history).
- **Sell**: the product's peak block. **Buy**: for each auction-bought ingredient its dip block; the recipe shows the
  dip of the ingredient that contributes the most to the cost, and the detail view lists every ingredient's.
- When there is under three weeks of history for the product or for that ingredient, the timing cell reads "Not
  enough history". When there is enough history but no usable pattern (the existing rule: too flat or too few valid
  blocks), it reads "No clear pattern", as the addon tooltip already does.

### Web

- New page **/crafts**, linked from the header.
- **Profession picker**: the 12 professions as toggles, stored in the browser (`tribal-market.professions`).
- **Table** per selected profession: recipe name (links to the product's item page), cost, sale value, profit,
  margin, buy time, sell time. Sorted by profit, highest first; recipes without a computable profit go last with the
  reason ("Product not listed", "No price for <ingredient>"). Expanding a row lists the ingredients with quantity,
  unit price, its source, and its own buy time.
- **Known recipes**: known rows are shown normally with a "Known" mark; unknown rows are dimmed. A switch "Only
  recipes I know" hides the rest. Stored in the browser (`tribal-market.known`, a set of crafted item ids). Every
  recipe that makes a known item counts as known, whichever profession it belongs to.
- No cap on rows: all recipes of the selected professions are listed.
- **Import**: a box "Paste the code from /tm recipes". Parsing the code marks its recipes as known and switches on
  the professions it names. A code replaces what was known for the professions it contains and leaves other
  professions untouched. An invalid code changes nothing and says why.
- One API route returns the recipes for the requested professions with all prices and patterns the table needs, so
  profit is computed on the server with the shared rule.

### Addon

- While a profession window is open (`TRADE_SKILL_SHOW` / `TRADE_SKILL_UPDATE`), the addon records that profession's
  known recipes as crafted item ids, per character, in a saved variable so several professions accumulate.
- `/tm recipes` opens a small window with a text box holding the code for the current character, selected for
  copying. With nothing recorded yet it says to open a profession window first.
- Code format, plain text so it is easy to check by eye and to test:
  `TM1;<profession name in English or as shown>;<itemId>,<itemId>,…` with one such group per profession, groups
  joined by `|`. The site matches recipes by **crafted item id**, which both the game and Blizzard's API expose; the
  profession name is only used to switch that profession on, and an unrecognised name is ignored without failing.
- The addon gets its first saved variable (a `## SavedVariables` line in the `.toc`); the sync script and
  `Data.lua` are not involved. On a non-English client the profession names in the code are not recognised, so the
  known marks apply but professions are not switched on automatically. Accepted.
- All game calls are wrapped as in the existing addon: a failure records an error for `/tm debug` and never raises.

## Left to the builder

- Table and column types, indexes, and query shapes.
- Exact layout, wording of secondary text, and responsive behaviour of the crafts table, consistent with the
  existing pages.
- How the copy window is built in the addon, and the event details of recording recipes.
- Batch sizes and pacing of the recipe sync within Blizzard's rate limits.
