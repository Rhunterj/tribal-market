# WoW Forever auction API: what the probe found

Probed 2026-12-22 with `npm run probe`. Everything below was observed, not taken from documentation.

## Endpoints (all `https://eu.api.blizzard.com`, `locale=en_GB`)

| Purpose | Path | Namespace |
|---|---|---|
| Token | `POST https://oauth.battle.net/token`, `grant_type=client_credentials`, basic auth | |
| Ruleset index | `/data/wow/ruleset/index` | `dynamic-forever-eu` |
| Ruleset | `/data/wow/ruleset/{id}` (1 = PvP, 2 = Normal; index also lists 3 and 15) | `dynamic-forever-eu` |
| House index | `/data/wow/ruleset/{id}/auctions/` (trailing slash) | `dynamic-forever-eu` |
| Item auctions | `/data/wow/ruleset/{id}/auctions/{houseId}` | `dynamic-forever-eu` |
| Commodities | `/data/wow/ruleset/{id}/auctions/{houseId}/commodities` | `dynamic-forever-eu` |
| Item | `/data/wow/item/{id}` | `static-forever-eu` |

All returned 200. Responses carry a `Last-Modified` header (used as the snapshot time). No realm paths exist.

## Houses

The index for ruleset 1 lists 15 houses, and the same house IDs with the same data are served under every ruleset path (ruleset 2 returned identical data for house 113). So the house ID, not the ruleset in the URL, selects the market.

| Set | Alliance | Horde | Blackwater (neutral) | Size |
|---|---|---|---|---|
| A | 110 | 113 | 116 | large (~175k item + ~125k commodity listings per faction house) |
| B | 111 | 114 | 117 | large |
| C | 112 | 115 | 118 | empty: item body has no `auctions` key; commodities body is `{"_links":…}` only |
| D | 119 | 120 | 121 | small (~15-25k) |
| E | 123 | 124 | 125 | small |

The API does not label which set is the EU PvP ruleset. It was settled on 2026-12-22 by comparing prices with the in-game Horde auction house: Thorium Headed Arrow was 31c in game (house 113: 30c, 114: 39c, 120: 90c, 124: 62c) and Swiftfeather Arrow 2s 79c (113: 2s 83c, 114: 2s 25c, 120: 9s, 124: 7s 30c). **EU PvP Horde is house 113** (set A; Alliance 110, Blackwater 116). `HOUSE_ID=113`.

## Listing shapes

Item auctions (`auctions[]`): `id`, `item`, `quantity` (always 1 in the sample), `time_left`, and `buyout` (total, copper) and/or `bid`. A listing with only `bid` has no buyout.

Commodities (`auctions[]`): `id`, `item: { id }`, `quantity`, `unit_price` (copper per unit), `time_left`. No bids, no variants.

No item ID appears in both the item and the commodity snapshot of a house.

`item` fields in item auctions: `id`, and optionally `bonus_lists` (number[]), `modifiers` ([{type, value}], only type 28 seen), `context` (number).

## Variants

- `bonus_lists` or `modifiers` present means a variant: the same item ID is listed with many different modifier values (2,374 of 3,388 items carrying modifier 28 had more than one value). These listings are dropped.
- `context` alone is not treated as a variant.
- In house 113: 6,038 distinct item IDs in item auctions, of which 2,021 appear only as variants; about 45% of item listings are variants. Plus about 1,400 commodity IDs. So roughly 5,400 tracked items per house.

## Item endpoint

`name` (string), `quality: { type: "POOR"|"COMMON"|"UNCOMMON"|"RARE"|"EPIC"|"LEGENDARY"|…, name }`, `media.id`. Some valid auction item IDs return no name (e.g. 11630 came back without one); treat as "not found" and retry later. Quality number mapping: POOR 0, COMMON 1, UNCOMMON 2, RARE 3, EPIC 4, LEGENDARY 5, anything else 1. The icon is not in this response (it needs a second `media` call); store `null` for now.

Many classic-era item IDs (e.g. 647, 720, 753, 791, 2203, 11630) return 404 from `static-forever-eu` but are served by `static-classic1x-eu` (647 is "Destiny", EPIC). The collector tries forever first and falls back to classic1x on a 404 or a missing name.

## Sizes and timing

One large house: about 19 MB (items) + 12 MB (commodities) of JSON per snapshot. The whole probe (30 house requests) took well under a minute. Snapshots observed about hourly.

## Fixtures

`packages/core/test/fixtures/`: `house-index.json`, `house-items.json` (house 113: first 190 listings, plus 3 bid-only, 3 context-only, 2 with both `bonus_lists` and `modifiers`), `house-commodities.json` (first 200), `house-empty.json` and `house-empty-commodities.json` (house 115), `item.json`.
