import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { lua, lauxlib, lualib, to_jsstring, to_luastring } from "fengari";

const dir = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(dir, "../TribalMarket/Format.lua"), "utf8");

/** Loads Format.lua into a fresh Lua state and evaluates `chunk` (Lua statements ending in `return ...`). */
function run(chunk: string): Array<string | number | boolean | undefined> {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  const fail = () => new Error(to_jsstring(lua.lua_tostring(L, -1)));
  if (lauxlib.luaL_dostring(L, to_luastring(source)) !== 0) throw fail();
  const base = lua.lua_gettop(L);
  if (lauxlib.luaL_dostring(L, to_luastring(chunk)) !== 0) throw fail();
  const out: Array<string | number | boolean | undefined> = [];
  for (let i = base + 1; i <= lua.lua_gettop(L); i++) {
    const t = lua.lua_type(L, i);
    out.push(
      t === lua.LUA_TNIL ? undefined : t === lua.LUA_TNUMBER ? lua.lua_tonumber(L, i) : t === lua.LUA_TBOOLEAN ? Boolean(lua.lua_toboolean(L, i)) : to_jsstring(lua.lua_tostring(L, i)),
    );
  }
  return out;
}

const NOW = 1798000000;
const header = (snapshotAt: number) => `generatedAt = ${NOW}, snapshotAt = ${snapshotAt}, houseId = 113, good = 0.10, bad = -0.10, staleHours = 24`;
const lines = (dataExpr: string, id: number) => run(`return TribalMarket_Format.Lines(${dataExpr}, ${id}, ${NOW})`);

const fresh = (items: string) => `{ ${header(NOW - 3 * 3600)}, items = { ${items} } }`;

describe("Money", () => {
  it.each([
    [842000, "84g 20s"],
    [305, "3s 5c"],
    [12, "12c"],
    [10000, "1g"],
    [10005, "1g"],
    [0, "0c"],
  ])("formats %i as %s", (copper, text) => {
    expect(run(`return TribalMarket_Format.Money(${copper})`)).toEqual([text]);
  });
});

describe("Age", () => {
  it.each([
    [2700, "45m old"],
    [0, "0m old"],
    [-500, "0m old"],
    [3 * 3600 + 59, "3h old"],
    [49 * 3600, "2d old"],
  ])("%i seconds is %s", (seconds, text) => {
    expect(run(`return TribalMarket_Format.Age(${NOW}, ${NOW - seconds})`)).toEqual([text]);
  });
});

describe("BlockLabel", () => {
  it.each([
    [54, "Sun 18-21"],
    [9, "Tue 03-06"],
    [0, "Mon 00-03"],
    [55, "Sun 21-24"],
  ])("block %i is %s", (block, text) => {
    expect(run(`return TribalMarket_Format.BlockLabel(${block})`)).toEqual([text]);
  });

  it.each(["-1", "56", "1.5", "nil", '"x"'])("returns nil for %s", (block) => {
    expect(run(`return TribalMarket_Format.BlockLabel(${block})`)).toEqual([undefined]);
  });
});

describe("Lines", () => {
  it("shows a good item with a weekly pattern", () => {
    expect(lines(fresh("[13468] = { m = 842000, n = 713000, b = 54, w = 9 }"), 13468)).toEqual([
      "AH: 84g 20s  (+18% vs norm)  good time to sell",
      "Peaks Sun 18-21, dips Tue 03-06  · data 3h old",
    ]);
  });

  it("shows a bad item", () => {
    expect(lines(fresh("[1] = { m = 600, n = 1000, b = 54, w = 9 }"), 1)).toEqual([
      "AH: 6s  (-40% vs norm)  bad time to sell",
      "Peaks Sun 18-21, dips Tue 03-06  · data 3h old",
    ]);
  });

  it("shows a normal item without a pattern", () => {
    expect(lines(fresh("[2589] = { m = 310, n = 300 }"), 2589)).toEqual([
      "AH: 3s 10c  (+3% vs norm)  normal",
      "No clear weekly pattern  · data 3h old",
    ]);
  });

  it("treats exactly +10% and -10% as good and bad", () => {
    expect(lines(fresh("[1] = { m = 1100, n = 1000 }, [2] = { m = 900, n = 1000 }"), 1)[0]).toBe("AH: 11s  (+10% vs norm)  good time to sell");
    expect(lines(fresh("[1] = { m = 1100, n = 1000 }, [2] = { m = 900, n = 1000 }"), 2)[0]).toBe("AH: 9s  (-10% vs norm)  bad time to sell");
  });

  it("treats a score just inside the threshold as normal", () => {
    expect(lines(fresh("[1] = { m = 1099, n = 1000 }"), 1)[0]).toBe("AH: 10s 99c  (+10% vs norm)  normal");
  });

  it("falls back to default thresholds and 24 stale hours", () => {
    const data = `{ snapshotAt = ${NOW - 3600}, items = { [1] = { m = 1200, n = 1000 } } }`;
    expect(lines(data, 1)).toEqual(["AH: 12s  (+20% vs norm)  good time to sell", "No clear weekly pattern  · data 1h old"]);
  });

  it("falls back to generatedAt when snapshotAt is missing", () => {
    const data = `{ generatedAt = ${NOW - 7200}, items = { [1] = { m = 1000, n = 1000 } } }`;
    expect(lines(data, 1)[1]).toBe("No clear weekly pattern  · data 2h old");
  });

  it("ignores an out-of-range pattern block", () => {
    expect(lines(fresh("[1] = { m = 1000, n = 1000, b = 99, w = 9 }"), 1)[1]).toBe("No clear weekly pattern  · data 3h old");
  });

  it("gives only the stale line when data is older than staleHours", () => {
    const data = `{ ${header(NOW - 49 * 3600)}, items = { [1] = { m = 1200, n = 1000 } } }`;
    expect(lines(data, 1)).toEqual(["AH data is 2d old. Run the sync script."]);
  });

  it("is still fresh at exactly staleHours", () => {
    const data = `{ ${header(NOW - 24 * 3600)}, items = { [1] = { m = 1000, n = 1000 } } }`;
    expect(lines(data, 1)[0]).toBe("AH: 10s  (0% vs norm)  normal");
  });

  it("returns nil for an item that is not in the data", () => {
    expect(lines(fresh("[1] = { m = 1000, n = 1000 }"), 2)).toEqual([undefined]);
  });

  it.each([
    ["nil data", "nil", 1],
    ["non-table data", "42", 1],
    ["nil items", `{ ${header(NOW)} }`, 1],
    ["non-table items", `{ ${header(NOW)}, items = 7 }`, 1],
    ["no timestamps", "{ items = { [1] = { m = 1, n = 1 } } }", 1],
  ])("returns nil for %s", (_name, data, id) => {
    expect(lines(data, id)).toEqual([undefined]);
  });

  it.each([
    ["n = 0", "{ m = 5, n = 0 }"],
    ["negative n", "{ m = 5, n = -3 }"],
    ["missing m", "{ n = 5 }"],
    ["missing n", "{ m = 5 }"],
    ["string m", '{ m = "5", n = 5 }'],
    ["non-table entry", "12"],
  ])("returns nil for an item entry with %s", (_name, entry) => {
    expect(lines(fresh(`[1] = ${entry}`), 1)).toEqual([undefined]);
  });
});

describe("faction", () => {
  const horde = (items: string) => `{ ${header(NOW - 3 * 3600)}, faction = "Horde", items = { ${items} } }`;
  const linesAs = (dataExpr: string, id: number, faction: string) => run(`return TribalMarket_Format.Lines(${dataExpr}, ${id}, ${NOW}, ${faction})`);

  it("adds nothing for a character of another faction", () => {
    expect(linesAs(horde("[1] = { m = 1200, n = 1000 }"), 1, '"Alliance"')).toEqual([undefined]);
    expect(linesAs(horde("[1] = { m = 1200, n = 1000 }"), 1, '"Neutral"')).toEqual([undefined]);
  });

  it("shows the lines for the data's faction, or when the faction is unknown", () => {
    const expected = ["AH: 12s  (+20% vs norm)  good time to sell", "No clear weekly pattern  · data 3h old"];
    expect(linesAs(horde("[1] = { m = 1200, n = 1000 }"), 1, '"Horde"')).toEqual(expected);
    expect(linesAs(horde("[1] = { m = 1200, n = 1000 }"), 1, "nil")).toEqual(expected);
  });

  it("shows the lines from an older file without a faction", () => {
    expect(linesAs(fresh("[1] = { m = 1200, n = 1000 }"), 1, '"Alliance"')[0]).toBe("AH: 12s  (+20% vs norm)  good time to sell");
  });
});

describe("Lines with the player's own scan", () => {
  const SNAP = NOW - 3 * 3600;
  const ITEM = "[13468] = { m = 842000, n = 713000, nl = 690000, b = 54, w = 9 }";
  const withScan = (dataExpr: string, scan: string, id = 13468, faction = "nil") =>
    run(`return TribalMarket_Format.Lines(${dataExpr}, ${id}, ${NOW}, ${faction}, ${scan})`);
  const scanAt = (price: number, at = SNAP + 3601) => `{ price = ${price}, at = ${at} }`;

  it("compares the scan price with nl and marks the line", () => {
    // 690000 * 1.18 = 814200 -> +18%
    expect(withScan(fresh(ITEM), scanAt(814200))).toEqual([
      "AH: 81g 42s  (+18% vs norm)  good time to sell  · your scan",
      "Peaks Sun 18-21, dips Tue 03-06  · data 3h old",
    ]);
  });

  it("floors a fractional scan price", () => {
    expect(withScan(fresh(ITEM), scanAt(814200.9))[0]).toBe("AH: 81g 42s  (+18% vs norm)  good time to sell  · your scan");
  });

  it("qualifies from one second past the snapshot's hour bucket", () => {
    expect(withScan(fresh(ITEM), scanAt(814200, SNAP + 3601))[0]).toContain("· your scan");
  });

  it("judges bad and normal with the same thresholds", () => {
    expect(withScan(fresh(ITEM), scanAt(600000))[0]).toBe("AH: 60g  (-13% vs norm)  bad time to sell  · your scan");
    expect(withScan(fresh(ITEM), scanAt(700000))[0]).toBe("AH: 70g  (+1% vs norm)  normal  · your scan");
  });

  it("uses the exact integer boundary against nl", () => {
    const data = fresh("[1] = { m = 1, n = 1, nl = 1000 }");
    expect(withScan(data, scanAt(1100), 1)[0]).toBe("AH: 11s  (+10% vs norm)  good time to sell  · your scan");
    expect(withScan(data, scanAt(900), 1)[0]).toBe("AH: 9s  (-10% vs norm)  bad time to sell  · your scan");
    expect(withScan(data, scanAt(1099), 1)[0]).toContain("normal");
  });

  it("takes thresholds from the data file", () => {
    const data = `{ generatedAt = ${NOW}, snapshotAt = ${SNAP}, good = 0.05, bad = -0.05, staleHours = 24, items = { [1] = { m = 1, n = 1, nl = 1000 } } }`;
    expect(withScan(data, scanAt(1050), 1)[0]).toContain("good time to sell");
  });

  const plain = lines(fresh(ITEM), 13468);
  it.each([
    ["no scan", "nil"],
    ["a scan not newer than the snapshot", scanAt(814200, SNAP)],
    ["a scan older than the snapshot", scanAt(814200, SNAP - 60)],
    ["a scan within the snapshot's hour bucket (exactly +3600 s)", scanAt(814200, SNAP + 3600)],
    ["an infinite price", "{ price = math.huge, at = " + (SNAP + 3601) + " }"],
    ["a NaN price", "{ price = 0/0, at = " + (SNAP + 3601) + " }"],
    ["a price that floors to zero", scanAt(0.5)],
    ["a zero price", scanAt(0)],
    ["a negative price", scanAt(-5)],
    ["a non-numeric price", '{ price = "814200", at = ' + (SNAP + 3601) + " }"],
    ["no price", `{ at = ${SNAP + 3601} }`],
    ["no time", "{ price = 814200 }"],
    ["a non-table scan", "814200"],
  ])("falls back to the snapshot price with %s", (_name, scan) => {
    expect(withScan(fresh(ITEM), scan)).toEqual(plain);
    expect(plain[0]).toBe("AH: 84g 20s  (+18% vs norm)  good time to sell");
  });

  it("falls back when the item has no nl (older data file), or a non-positive one", () => {
    const old = lines(fresh("[13468] = { m = 842000, n = 713000, b = 54, w = 9 }"), 13468);
    expect(withScan(fresh("[13468] = { m = 842000, n = 713000, b = 54, w = 9 }"), scanAt(814200))).toEqual(old);
    expect(withScan(fresh("[13468] = { m = 842000, n = 713000, nl = 0, b = 54, w = 9 }"), scanAt(814200))).toEqual(old);
    expect(withScan(fresh("[13468] = { m = 842000, n = 713000, nl = -3, b = 54, w = 9 }"), scanAt(814200))).toEqual(old);
  });

  it("uses generatedAt as the snapshot time when snapshotAt is missing", () => {
    const data = `{ generatedAt = ${NOW - 3600}, good = 0.10, bad = -0.10, staleHours = 24, items = { ${ITEM} } }`;
    expect(withScan(data, scanAt(814200, NOW - 3600 + 3601))[0]).toContain("· your scan");
    expect(withScan(data, scanAt(814200, NOW - 3600 + 3600))[0]).not.toContain("your scan");
  });

  it("still shows the stale line, nothing for other factions or missing items", () => {
    const stale = `{ generatedAt = ${NOW}, snapshotAt = ${NOW - 30 * 3600}, good = 0.10, bad = -0.10, staleHours = 24, items = { ${ITEM} } }`;
    expect(withScan(stale, scanAt(814200, NOW))).toEqual(["AH data is 30h old. Run the sync script."]);
    const horde = `{ ${header(SNAP)}, faction = "Horde", items = { ${ITEM} } }`;
    expect(withScan(horde, scanAt(814200), 13468, '"Alliance"')).toEqual([undefined]);
    expect(withScan(fresh(ITEM), scanAt(814200), 999)).toEqual([undefined]);
  });
});

describe("Status", () => {
  const status = (dataExpr: string, faction = "nil") => run(`return TribalMarket_Format.Status(${dataExpr}, ${NOW}, ${faction})`);

  it("gives item count and data age", () => {
    expect(status(`{ ${header(NOW - 3 * 3600)}, faction = "Horde", items = { [1] = { m = 1, n = 1 }, [2] = { m = 1, n = 1 } } }`, '"Horde"')).toEqual([
      "Tribal Market: 2 items, data 3h old",
    ]);
  });

  it("says which faction the data is for on a character of another faction", () => {
    expect(status(`{ ${header(NOW)}, faction = "Horde", items = {} }`, '"Alliance"')).toEqual(["Tribal Market: data is for Horde characters."]);
  });

  it("says there is no data yet without a data table", () => {
    expect(status("nil")).toEqual(["Tribal Market: no data yet. Run the sync script."]);
    expect(status(`{ ${header(NOW)} }`)).toEqual(["Tribal Market: no data yet. Run the sync script."]);
  });
});

describe("RecipeCode", () => {
  const code = (expr: string) => run(`return TribalMarket_Format.RecipeCode(${expr})`)[0];

  it("sorts professions and ids and writes an empty profession with no ids", () => {
    expect(code("{ Cooking = {}, Alchemy = { [2455] = true, [2454] = true } }")).toBe("TM1;Alchemy;2454,2455|TM1;Cooking;");
  });

  it("returns nil for a non-table or no professions", () => {
    expect(code("nil")).toBeUndefined();
    expect(code("{}")).toBeUndefined();
    expect(code("'x'")).toBeUndefined();
  });

  it("removes ; and | from names", () => {
    expect(code('{ ["Al;ch|emy"] = { [1] = true } }')).toBe("TM1;Alchemy;1");
  });

  it("skips a profession whose name is empty after stripping, and returns nil when only those remain", () => {
    expect(code('{ [";|"] = { [1] = true }, ["|;"] = { [2] = true }, B = { [3] = true } }')).toBe("TM1;B;3");
    expect(code('{ ["|;"] = { [2] = true } }')).toBeUndefined();
  });

  it("ignores keys that are not positive integers", () => {
    expect(code('{ A = { [0] = true, [-1] = true, [1.5] = true, x = true, [7] = true } }')).toBe("TM1;A;7");
  });
});

describe("Lua 5.1 compatibility", () => {
  it("does not use syntax the game client's Lua lacks", () => {
    const code = source
      .split("\n")
      .map((line) => line.replace(/--.*$/, ""))
      .join("\n");
    expect(code).not.toMatch(/\/\//);
    expect(code).not.toMatch(/<<|>>/);
    expect(code).not.toMatch(/\bgoto\b/);
    expect(code).not.toMatch(/table\.unpack|\bunpack\b/);
  });
});
