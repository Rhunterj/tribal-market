import { describe, expect, it } from "vitest";
import { lua, lauxlib, lualib, to_jsstring, to_luastring } from "fengari";
import { CONFIG } from "../src/config.js";
import { renderAddonData } from "../src/lua.js";

const meta = { generatedAt: 1798000000, snapshotAt: 1797998400, houseId: 2 };

/** Runs the generated file and returns a reader for a Lua expression on TribalMarket_Data. */
function load(source: string) {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  if (lauxlib.luaL_dostring(L, to_luastring(source)) !== 0) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
  return (expr: string): unknown => {
    if (lauxlib.luaL_dostring(L, to_luastring(`return ${expr}`)) !== 0) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
    const t = lua.lua_type(L, -1);
    const v = t === lua.LUA_TNIL ? undefined : t === lua.LUA_TNUMBER ? lua.lua_tonumber(L, -1) : to_jsstring(lua.lua_tostring(L, -1));
    lua.lua_pop(L, 1);
    return v;
  };
}

describe("renderAddonData", () => {
  const rows = [
    { id: 2589, market: 310, median: 300, nl: null, best: null, worst: null },
    { id: 13468, market: 842000, median: 713000, nl: 690000, best: 54, worst: 9 },
  ];

  it("round-trips through a Lua interpreter", () => {
    const get = load(renderAddonData(rows, meta));
    expect(get("TribalMarket_Data.items[13468].m")).toBe(842000);
    expect(get("TribalMarket_Data.items[13468].n")).toBe(713000);
    expect(get("TribalMarket_Data.items[13468].b")).toBe(54);
    expect(get("TribalMarket_Data.items[13468].w")).toBe(9);
    expect(get("TribalMarket_Data.items[2589].m")).toBe(310);
    expect(get("TribalMarket_Data.items[2589].b")).toBeUndefined();
    expect(get("TribalMarket_Data.items[2589].w")).toBeUndefined();
    expect(get("TribalMarket_Data.good")).toBe(0.1);
    expect(get("TribalMarket_Data.bad")).toBe(-0.1);
    expect(get("TribalMarket_Data.staleHours")).toBe(24);
    expect(get("TribalMarket_Data.generatedAt")).toBe(1798000000);
    expect(get("TribalMarket_Data.snapshotAt")).toBe(1797998400);
    expect(get("TribalMarket_Data.houseId")).toBe(2);
  });

  it("writes the faction the data is for, when given", () => {
    expect(load(renderAddonData(rows, { ...meta, faction: "Horde" }))("TribalMarket_Data.faction")).toBe("Horde");
    expect(renderAddonData(rows, { ...meta, faction: "Horde" })).toMatch(/^TribalMarket_Data = \{\n.*houseId = 2, faction = "Horde",\n/);
    expect(load(renderAddonData(rows, meta))("TribalMarket_Data.faction")).toBeUndefined();
  });

  it("refuses a faction that is not a plain word (it is written into code the game runs)", () => {
    expect(() => renderAddonData(rows, { ...meta, faction: 'Horde" os.exit() --' })).toThrow(/faction/);
    expect(() => renderAddonData(rows, { ...meta, faction: "" })).toThrow(/faction/);
  });

  it("takes thresholds from CONFIG", () => {
    const get = load(renderAddonData(rows, meta));
    expect(get("TribalMarket_Data.good")).toBe(CONFIG.goodPct);
    expect(get("TribalMarket_Data.bad")).toBe(CONFIG.badPct);
    expect(get("TribalMarket_Data.staleHours")).toBe(CONFIG.staleHours);
  });

  it("is deterministic and sorted by id", () => {
    const a = renderAddonData(rows, meta);
    expect(renderAddonData([...rows].reverse(), meta)).toBe(a);
    expect(a.indexOf("[2589]")).toBeLessThan(a.indexOf("[13468]"));
  });

  it("writes integers only", () => {
    const text = renderAddonData([{ id: 1, market: 10.6, median: 9.4, nl: null, best: 3.2, worst: 4 }], meta);
    expect(text).toContain("[1] = { m = 11, n = 9, b = 3, w = 4 }");
  });

  it("yields an empty items table for no rows", () => {
    const text = renderAddonData([], meta);
    expect(text).toContain("items = {}");
    const get = load(text);
    expect(get("next(TribalMarket_Data.items) == nil and 'empty' or 'full'")).toBe("empty");
  });
});

describe("renderAddonData nl (median of the lowest buyout)", () => {
  const row = (nl: number | null) => ({ id: 13468, market: 842000, median: 713000, nl, best: 54, worst: 9 });
  const meta2 = { generatedAt: 1798000000, snapshotAt: 1797998400, houseId: 2 };

  it("writes nl between n and b", () => {
    const text = renderAddonData([row(690000)], meta2);
    expect(text).toContain("[13468] = { m = 842000, n = 713000, nl = 690000, b = 54, w = 9 },");
  });

  it("round-trips through Lua and keeps the file's wrapper intact", () => {
    const text = renderAddonData([row(690000)], meta2);
    expect(text).toMatch(/^TribalMarket_Data = \{\n[\s\S]*\n\}\n$/);
    expect(load(text)("TribalMarket_Data.items[13468].nl")).toBe(690000);
  });

  it.each([null, 0, -5, 12.5, Number.NaN, Number.POSITIVE_INFINITY])("omits nl when it is %s", (nl) => {
    const text = renderAddonData([row(nl)], meta2);
    expect(text).toContain("[13468] = { m = 842000, n = 713000, b = 54, w = 9 },");
    expect(text).not.toContain("nl");
  });
});
