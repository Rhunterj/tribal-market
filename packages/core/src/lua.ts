import { CONFIG } from "./config.js";

import type { AddonRow } from "./types.js";

const int = (n: number) => String(Math.round(n));

/**
 * The addon's data file (Lua). Deterministic: items sorted by id, integers only for prices and block indexes. Times are Unix seconds.
 * `faction` ("Horde", as UnitFactionGroup names it) tells the addon which characters the data is for; omitted, the addon shows it to all.
 */
export function renderAddonData(rows: AddonRow[], meta: { generatedAt: number; snapshotAt: number; houseId: number; faction?: string }): string {
  if (meta.faction !== undefined && !/^[A-Za-z]+$/.test(meta.faction)) throw new Error(`faction must be a plain word, got ${JSON.stringify(meta.faction)}`);
  const faction = meta.faction === undefined ? "" : ` faction = "${meta.faction}",`;
  const items = [...rows]
    .sort((a, b) => a.id - b.id)
    .map((r) => {
      const fields = [`m = ${int(r.market)}`, `n = ${int(r.median)}`];
      if (Number.isInteger(r.nl) && r.nl! > 0) fields.push(`nl = ${int(r.nl!)}`);
      if (r.best !== null && r.worst !== null) fields.push(`b = ${int(r.best)}`, `w = ${int(r.worst)}`);
      return `    [${int(r.id)}] = { ${fields.join(", ")} },`;
    });
  return [
    "TribalMarket_Data = {",
    `  generatedAt = ${int(meta.generatedAt)}, snapshotAt = ${int(meta.snapshotAt)}, houseId = ${int(meta.houseId)},${faction}`,
    `  good = ${CONFIG.goodPct}, bad = ${CONFIG.badPct}, staleHours = ${CONFIG.staleHours},`,
    items.length === 0 ? "  items = {}," : ["  items = {", ...items, "  },"].join("\n"),
    "}",
    "",
  ].join("\n");
}
