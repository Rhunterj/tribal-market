import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { lua, lauxlib, lualib, to_jsstring, to_luastring } from "fengari";

const dir = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(dir, "../TribalMarket", name), "utf8");

const NOW = 1798000000;
const DATA = `TribalMarket_Data = { generatedAt = ${NOW}, snapshotAt = ${NOW - 3 * 3600}, houseId = 113, faction = "Horde", good = 0.1, bad = -0.1, staleHours = 24,
  items = { [13468] = { m = 842000, n = 713000 } } }`;

/** Minimal stand-ins for the WoW API that Core.lua touches; `faction` is what UnitFactionGroup returns ("nil" removes the API). */
const stubs = (faction: string) => `
GetServerTime = function() return ${NOW} end
printed = {}
print = function(s) printed[#printed + 1] = s end
SlashCmdList = {}
local function makeTooltip()
  local t = { lines = {} }
  function t:HookScript() end
  function t:AddLine(s) self.lines[#self.lines + 1] = s end
  function t:Show() end
  function t:GetItem() return "Black Lotus", "|Hitem:13468::|h[Black Lotus]|h" end
  return t
end
GameTooltip = makeTooltip()
ItemRefTooltip = makeTooltip()
Enum = { TooltipDataType = { Item = 0 } }
TooltipDataProcessor = { AddTooltipPostCall = function(_, fn) postCall = fn end }
${faction === "nil" ? "UnitFactionGroup = nil" : `UnitFactionGroup = function(unit) return ${faction} end`}
`;

/** Loads Format.lua, a data file and Core.lua with the stubs, shows the item tooltip and runs /tribalmarket. */
function play(faction: string, data = DATA): { tooltip: string[]; slash: string } {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  const exec = (code: string) => {
    if (lauxlib.luaL_dostring(L, to_luastring(code)) !== 0) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
  };
  exec(stubs(faction));
  exec(read("Format.lua"));
  exec(data);
  exec(read("Core.lua"));
  exec(`postCall(GameTooltip, { id = 13468 }); SlashCmdList["TRIBALMARKET"]("")
        return table.concat(GameTooltip.lines, "\\n"), printed[1]`);
  const tooltip = to_jsstring(lua.lua_tostring(L, -2));
  const slash = to_jsstring(lua.lua_tostring(L, -1));
  return { tooltip: tooltip === "" ? [] : tooltip.split("\n"), slash };
}

describe("Core.lua", () => {
  it("adds the lines for a Horde character", () => {
    const { tooltip, slash } = play('"Horde"');
    expect(tooltip).toEqual(["AH: 84g 20s  (+18% vs norm)  good time to sell", "No clear weekly pattern  · data 3h old"]);
    expect(slash).toBe("Tribal Market: 1 items, data 3h old");
  });

  it("adds nothing for an Alliance character and says who the data is for", () => {
    const { tooltip, slash } = play('"Alliance"');
    expect(tooltip).toEqual([]);
    expect(slash).toBe("Tribal Market: data is for Horde characters.");
  });

  it("shows the lines when the faction API is missing or answers nil", () => {
    expect(play("nil").tooltip).toHaveLength(2);
    expect(play("nil", DATA).slash).toBe("Tribal Market: 1 items, data 3h old");
    expect(play("nil --[[returns nothing]]").tooltip).toHaveLength(2);
  });

  it("shows the lines from an older data file without a faction, whatever the character", () => {
    expect(play('"Alliance"', DATA.replace('faction = "Horde", ', "")).tooltip).toHaveLength(2);
  });
});

describe("Core.lua with Auctionator", () => {
  const DATA_NL = DATA.replace("n = 713000 }", "n = 713000, nl = 690000 }");
  const PLAIN = ["AH: 84g 20s  (+18% vs norm)  good time to sell", "No clear weekly pattern  · data 3h old"];
  const SCAN = ["AH: 81g 42s  (+18% vs norm)  good time to sell  · your scan", "No clear weekly pattern  · data 3h old"];

  /**
   * `setup` is Lua run after the stubs and before Core.lua (defines Auctionator); `script` runs after Core.lua and
   * returns nothing; then the tooltip is shown. `fire` triggers PLAYER_LOGIN.
   */
  function game(setup: string, script = "", data = DATA_NL, fire = true, after = ""): string[] {
    const L = lauxlib.luaL_newstate();
    lualib.luaL_openlibs(L);
    const exec = (code: string) => {
      if (lauxlib.luaL_dostring(L, to_luastring(code)) !== 0) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
    };
    exec(stubs('"Horde"'));
    exec(`
      frames = {}
      CreateFrame = function()
        local f = { events = {} }
        function f:RegisterEvent(e) self.events[e] = true end
        function f:SetScript(_, fn) self.onEvent = fn end
        frames[#frames + 1] = f
        return f
      end
      dbUpdate = nil
      calls = {}
    `);
    exec(setup);
    exec(read("Format.lua"));
    exec(data);
    exec(read("Core.lua"));
    if (fire) exec(`for _, f in ipairs(frames) do if f.events.PLAYER_LOGIN then f.onEvent(f, "PLAYER_LOGIN") end end`);
    exec(script);
    exec(`postCall(GameTooltip, { id = 13468 }); out = table.concat(GameTooltip.lines, "\\n")`);
    exec(after);
    exec("return out");
    const out = to_jsstring(lua.lua_tostring(L, -1));
    return out === "" ? [] : out.split("\n");
  }

  const auctionator = (price: string, age: string) => `
    Auctionator = { API = { v1 = {
      RegisterForDBUpdate = function(id, fn) calls[#calls + 1] = "reg:" .. tostring(id); dbUpdate = fn end,
      GetAuctionPriceByItemID = function(id, item) calls[#calls + 1] = "price:" .. tostring(id) .. ":" .. tostring(item); return ${price} end,
      GetAuctionAgeByItemID = function(id, item) calls[#calls + 1] = "age:" .. tostring(id) .. ":" .. tostring(item); return ${age} end,
    } } }`;

  it("shows the scan price against nl once a scan happened this session", () => {
    expect(game(auctionator("814200", "0"), "dbUpdate()")).toEqual(SCAN);
  });

  it("registers once, as TribalMarket, at PLAYER_LOGIN and not before", () => {
    expect(game(auctionator("814200", "0"), "", DATA_NL, true, 'assert(calls[1] == "reg:TribalMarket" and #calls == 1, table.concat(calls, ","))')).toEqual(PLAIN);
    expect(game(auctionator("814200", "0"), "", DATA_NL, false, "assert(#calls == 0)")).toEqual(PLAIN);
  });

  it("shows the plain lines until a scan has happened", () => {
    expect(game(auctionator("814200", "0"))).toEqual(PLAIN);
  });

  it("asks Auctionator with the caller id and a numeric item id", () => {
    game(auctionator("814200", "0"), "dbUpdate()", DATA_NL, true, "assert(calls[2] == 'price:TribalMarket:13468' and calls[3] == 'age:TribalMarket:13468', table.concat(calls, ','))");
  });

  it.each([
    ["no price", "nil", "0"],
    ["a zero price", "0", "0"],
    ["an item last seen yesterday", "814200", "1"],
    ["no age", "814200", "nil"],
  ])("shows the plain lines with %s", (_n, price, age) => {
    expect(game(auctionator(price, age), "dbUpdate()")).toEqual(PLAIN);
  });

  it("shows the plain lines when an Auctionator call raises", () => {
    expect(game(auctionator("error('boom')", "0"), "dbUpdate()")).toEqual(PLAIN);
    expect(game(auctionator("814200", "error('boom')"), "dbUpdate()")).toEqual(PLAIN);
  });

  it("is inert without Auctionator, with an incomplete API, or when registering raises", () => {
    expect(game("", "")).toEqual(PLAIN);
    expect(game("Auctionator = {}", "")).toEqual(PLAIN);
    expect(game("Auctionator = { API = { v1 = {} } }", "")).toEqual(PLAIN);
    expect(game("Auctionator = { API = { v1 = { RegisterForDBUpdate = function() error('no') end } } }", "")).toEqual(PLAIN);
    expect(game("Auctionator = { API = { v1 = { RegisterForDBUpdate = function(_, fn) dbUpdate = fn end } } }", "dbUpdate()")).toEqual(PLAIN);
  });

  it("works when Auctionator is defined only after Core.lua loaded (found again at login)", () => {
    const code = auctionator("814200", "0");
    expect(game("", `${code}\nfor _, f in ipairs(frames) do f.onEvent(f, "PLAYER_LOGIN") end\ndbUpdate()`)).toEqual(SCAN);
  });

  it("ignores the scan for an older data file without nl", () => {
    expect(game(auctionator("814200", "0"), "dbUpdate()", DATA)).toEqual(PLAIN);
  });
});
