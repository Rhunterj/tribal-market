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
function play(faction: string, data = DATA, shows = 1): { tooltip: string[]; slash: string } {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  const exec = (code: string) => {
    if (lauxlib.luaL_dostring(L, to_luastring(code)) !== 0) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
  };
  exec(stubs(faction));
  exec(read("Format.lua"));
  exec(data);
  exec(read("Core.lua"));
  exec(`for _ = 1, ${shows} do postCall(GameTooltip, { id = 13468 }) end; SlashCmdList["TRIBALMARKET"]("")
        return table.concat(GameTooltip.lines, "\\n"), printed[1]`);
  const tooltip = to_jsstring(lua.lua_tostring(L, -2));
  const slash = to_jsstring(lua.lua_tostring(L, -1));
  return { tooltip: tooltip === "" ? [] : tooltip.split("\n"), slash };
}

describe("Core.lua", () => {
  it("adds the lines for a Horde character", () => {
    const { tooltip, slash } = play('"Horde"');
    expect(tooltip).toEqual(["AH: 84g 20s  (+18% vs norm)  good time to sell", "No clear weekly pattern  · data 3h old", "Item ID: 13468"]);
    expect(slash).toBe("Tribal Market: 1 items, data 3h old");
  });

  it("adds nothing for an Alliance character and says who the data is for", () => {
    const { tooltip, slash } = play('"Alliance"');
    expect(tooltip).toEqual(["Item ID: 13468"]);
    expect(slash).toBe("Tribal Market: data is for Horde characters.");
  });

  it("shows the lines when the faction API is missing or answers nil", () => {
    expect(play("nil").tooltip).toHaveLength(3);
    expect(play("nil", DATA).slash).toBe("Tribal Market: 1 items, data 3h old");
    expect(play("nil --[[returns nothing]]").tooltip).toHaveLength(3);
  });

  it("shows the lines from an older data file without a faction, whatever the character", () => {
    expect(play('"Alliance"', DATA.replace('faction = "Horde", ', "")).tooltip).toHaveLength(3);
  });

  it("shows the item ID even when there is no price data for the item, or no data file at all", () => {
    expect(play('"Horde"', DATA.replace("[13468]", "[1]")).tooltip).toEqual(["Item ID: 13468"]);
    expect(play('"Horde"', "TribalMarket_Data = nil").tooltip).toEqual(["Item ID: 13468"]);
  });

  it("adds the lines again each time the client rebuilds the tooltip, even if it never reports the tooltip as cleared", () => {
    // The stub tooltip never runs OnTooltipCleared, like a client that rebuilds a tooltip without that script firing.
    const L = lauxlib.luaL_newstate();
    lualib.luaL_openlibs(L);
    const exec = (code: string) => {
      if (lauxlib.luaL_dostring(L, to_luastring(code)) !== 0) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
    };
    exec(stubs('"Horde"'));
    exec(read("Format.lua"));
    exec(DATA);
    exec(read("Core.lua"));
    exec(`postCall(GameTooltip, { id = 13468 }); GameTooltip.lines = {}; postCall(GameTooltip, { id = 13468 })
          return #GameTooltip.lines`);
    expect(lua.lua_tonumber(L, -1)).toBe(3);
  });

  it("reports what the tooltip hook has done with /tm debug", () => {
    const L = lauxlib.luaL_newstate();
    lualib.luaL_openlibs(L);
    const exec = (code: string) => {
      if (lauxlib.luaL_dostring(L, to_luastring(code)) !== 0) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
    };
    exec(stubs('"Horde"'));
    exec(read("Format.lua"));
    exec(DATA);
    exec(read("Core.lua"));
    exec(`SlashCmdList["TRIBALMARKET"]("debug"); first = printed[#printed]
          postCall(GameTooltip, { id = 13468 })
          GameTooltip.AddLine = function() error("boom") end
          postCall(GameTooltip, { id = 13468 })
          SlashCmdList["TRIBALMARKET"](" Debug "); return first, printed[#printed]`);
    expect(to_jsstring(lua.lua_tostring(L, -2))).toBe("Tribal Market debug: hook=processor, calls=0, shown=0, last item=none, last error=none");
    expect(to_jsstring(lua.lua_tostring(L, -1))).toMatch(/^Tribal Market debug: hook=processor, calls=2, shown=1, last item=13468, last error=.*boom/);
  });
});

describe("Core.lua with Auctionator", () => {
  const DATA_NL = DATA.replace("n = 713000 }", "n = 713000, nl = 690000 }");
  const PLAIN = ["AH: 84g 20s  (+18% vs norm)  good time to sell", "No clear weekly pattern  · data 3h old", "Item ID: 13468"];
  const SCAN = ["AH: 81g 42s  (+18% vs norm)  good time to sell  · your scan", "No clear weekly pattern  · data 3h old", "Item ID: 13468"];
  const SNAP = NOW - 3 * 3600;

  /**
   * Runs, in order: stubs, `setup` (Lua, before Core.lua: defines Auctionator), Core.lua, PLAYER_LOGIN, `script`
   * (Lua; may call show(), which returns the tooltip lines joined by newlines, and set clock). Returns what the last
   * show() returned (a show() is done after the script if the script did not call one).
   */
  function game(setup: string, script = "", data = DATA_NL): string[] {
    const L = lauxlib.luaL_newstate();
    lualib.luaL_openlibs(L);
    const exec = (code: string) => {
      if (lauxlib.luaL_dostring(L, to_luastring(code)) !== 0) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
    };
    exec(stubs('"Horde"'));
    exec(`
      clock = ${NOW}
      GetServerTime = function() return clock end
      frames = {}
      CreateFrame = function()
        local f = { events = {} }
        function f:RegisterEvent(e) self.events[e] = true end
        function f:SetScript(_, fn) self.onEvent = fn end
        frames[#frames + 1] = f
        return f
      end
      hooksecurefunc = function(t, name, fn)
        local orig = t[name]
        t[name] = function(...) local r = orig(...); fn(...); return r end
      end
      function login() for _, f in ipairs(frames) do if f.events.PLAYER_LOGIN then f.onEvent(f, "PLAYER_LOGIN") end end end
      function show()
        GameTooltip.lines = {}
        GameTooltip.TribalMarket_added = nil
        postCall(GameTooltip, { id = 13468 })
        shown = table.concat(GameTooltip.lines, "\\n")
        return shown
      end
      calls = {}
      shown = nil
    `);
    exec(setup);
    exec(read("Format.lua"));
    exec(data);
    exec(read("Core.lua"));
    exec("login()");
    exec(script);
    exec("return shown or show()");
    const out = to_jsstring(lua.lua_tostring(L, -1));
    return out === "" ? [] : out.split("\n");
  }

  /** Auctionator with a price database whose SetPrice records into db, and a price API answering price/age (Lua expressions). */
  const auctionator = (price: string, age: string) => `
    Auctionator = { Database = { SetPrice = function(self, key, p) self.last = key end }, API = { v1 = {
      GetAuctionPriceByItemID = function(id, item) calls[#calls + 1] = "price:" .. tostring(id) .. ":" .. tostring(item); return ${price} end,
      GetAuctionAgeByItemID = function(id, item) calls[#calls + 1] = "age:" .. tostring(id) .. ":" .. tostring(item); return ${age} end,
    } } }`;
  const write = (key: string, at: number) => `clock = ${at}; Auctionator.Database:SetPrice("${key}", 814200, 5)`;

  it("shows the scan price against nl when Auctionator recorded the item's price after the snapshot", () => {
    expect(game(auctionator("814200", "0"), write("13468", NOW))).toEqual(SCAN);
  });

  it("shows the plain lines when nothing was recorded this session", () => {
    expect(game(auctionator("814200", "0"))).toEqual(PLAIN);
  });

  it("does not present an older price as a scan because some other item was recorded later (a one-item search)", () => {
    expect(game(auctionator("814200", "0"), write("999", NOW))).toEqual(PLAIN);
  });

  it("shows the plain lines when the item's price was recorded before the snapshot, whatever happened since", () => {
    expect(game(auctionator("814200", "0"), `${write("13468", SNAP - 600)}\n${write("999", NOW)}`)).toEqual(PLAIN);
  });

  it("shows the plain lines when the price was recorded before the hook existed, even with age 0", () => {
    // Auctionator's database appears only after our first tooltip: a write before that has no time.
    const script = `
      show()
      clock = ${NOW}
      Auctionator.Database = pendingDb
      Auctionator.Database:SetPrice("13468", 814200, 5)   -- not hooked yet
      show()`;
    expect(game(`${auctionator("814200", "0")}; pendingDb = Auctionator.Database; Auctionator.Database = nil`, script)).toEqual(PLAIN);
  });

  it("hooks a database that appears after login, at the next tooltip, and sees later writes", () => {
    const script = `
      Auctionator.Database = pendingDb
      show()                              -- hooks here
      ${write("13468", NOW)}
      show()`;
    expect(game(`${auctionator("814200", "0")}; pendingDb = Auctionator.Database; Auctionator.Database = nil`, script)).toEqual(SCAN);
  });

  it("hooks a replaced database again", () => {
    const script = `
      show()
      Auctionator.Database = { SetPrice = function() end }
      show()
      ${write("13468", NOW)}
      show()`;
    expect(game(auctionator("814200", "0"), script)).toEqual(SCAN);
  });

  it("hooks once: two tooltips do not stack hooks", () => {
    const script = `
      show(); show(); show()
      hookCalls = 0
      local real = hooksecurefunc
      ${write("13468", NOW)}
      show()`;
    expect(game(`${auctionator("814200", "0")}; local real = hooksecurefunc; hooksecurefunc = function(...) hookCount = (hookCount or 0) + 1; return real(...) end`, script + "\nassert(hookCount == 1, tostring(hookCount))")).toEqual(SCAN);
  });

  it("asks Auctionator with the caller id and a numeric item id", () => {
    const lines = game(auctionator("814200", "0"), `${write("13468", NOW)}\nshow()\nassert(calls[1] == 'price:TribalMarket:13468' and calls[2] == 'age:TribalMarket:13468', table.concat(calls, ','))`);
    expect(lines).toEqual(SCAN);
  });

  it.each([
    ["no price", "nil", "0"],
    ["a zero price", "0", "0"],
    ["an item last seen yesterday", "814200", "1"],
    ["no age", "814200", "nil"],
  ])("shows the plain lines with %s", (_n, price, age) => {
    expect(game(auctionator(price, age), write("13468", NOW))).toEqual(PLAIN);
  });

  it("shows the plain lines when an Auctionator call raises", () => {
    expect(game(auctionator("error('boom')", "0"), write("13468", NOW))).toEqual(PLAIN);
    expect(game(auctionator("814200", "error('boom')"), write("13468", NOW))).toEqual(PLAIN);
  });

  it("is inert without Auctionator, its database, hooksecurefunc, or with an incomplete API", () => {
    expect(game("", "")).toEqual(PLAIN);
    expect(game("Auctionator = {}", "")).toEqual(PLAIN);
    expect(game("Auctionator = { Database = {}, API = { v1 = {} } }", "")).toEqual(PLAIN);
    expect(game("Auctionator = { Database = { SetPrice = 5 }, API = { v1 = {} } }", "")).toEqual(PLAIN);
    expect(game(`${auctionator("814200", "0")}; hooksecurefunc = nil`, write("13468", NOW))).toEqual(PLAIN);
    expect(game(`${auctionator("814200", "0")}; hooksecurefunc = function() error("no") end`, write("13468", NOW))).toEqual(PLAIN);
    expect(game("Auctionator = { Database = { SetPrice = function() end }, API = { v1 = {} } }", write("13468", NOW))).toEqual(PLAIN);
  });

  it("ignores the scan for an older data file without nl", () => {
    expect(game(auctionator("814200", "0"), write("13468", NOW), DATA)).toEqual(PLAIN);
  });
});
