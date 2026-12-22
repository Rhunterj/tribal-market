import { CONFIG } from "./config.js";

type AddonRow = { id: number; market: number; median: number; best: number | null; worst: number | null };

const int = (n: number) => String(Math.round(n));

/** The addon's data file (Lua). Deterministic: items sorted by id, integers only for prices and block indexes. Times are Unix seconds. */
export function renderAddonData(rows: AddonRow[], meta: { generatedAt: number; snapshotAt: number; houseId: number }): string {
  const items = [...rows]
    .sort((a, b) => a.id - b.id)
    .map((r) => {
      const fields = [`m = ${int(r.market)}`, `n = ${int(r.median)}`];
      if (r.best !== null && r.worst !== null) fields.push(`b = ${int(r.best)}`, `w = ${int(r.worst)}`);
      return `    [${int(r.id)}] = { ${fields.join(", ")} },`;
    });
  return [
    "WowAH_Data = {",
    `  generatedAt = ${int(meta.generatedAt)}, snapshotAt = ${int(meta.snapshotAt)}, houseId = ${int(meta.houseId)},`,
    `  good = ${CONFIG.goodPct}, bad = ${CONFIG.badPct}, staleHours = ${CONFIG.staleHours},`,
    items.length === 0 ? "  items = {}," : ["  items = {", ...items, "  },"].join("\n"),
    "}",
    "",
  ].join("\n");
}
