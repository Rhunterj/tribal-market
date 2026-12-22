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

  it("adds nothing when there is no price data for the item, or no data file at all", () => {
    expect(play('"Horde"', DATA.replace("[13468]", "[1]")).tooltip).toEqual([]);
    expect(play('"Horde"', "TribalMarket_Data = nil").tooltip).toEqual([]);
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
    expect(lua.lua_tonumber(L, -1)).toBe(2);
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
    expect(to_jsstring(lua.lua_tostring(L, -2))).toBe("Tribal Market debug: hook=processor, calls=0, shown=0, last item=none, last error=none, recipes=0, api=none");
    expect(to_jsstring(lua.lua_tostring(L, -1))).toMatch(/^Tribal Market debug: hook=processor, calls=2, shown=1, last item=13468, last error=.*boom/);
  });
});

describe("Core.lua with Auctionator", () => {
  const DATA_NL = DATA.replace("n = 713000 }", "n = 713000, nl = 690000 }");
  const PLAIN = ["AH: 84g 20s  (+18% vs norm)  good time to sell", "No clear weekly pattern  · data 3h old"];
  const SCAN = ["AH: 81g 42s  (+18% vs norm)  good time to sell  · your scan", "No clear weekly pattern  · data 3h old"];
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

describe("Core.lua recipes", () => {
  /** Runs stubs, a fake trade skill API and window, `setup`, Core.lua, then `script`; returns what the script returns as strings. */
  function game(setup: string, script: string, loadApi = true): string[] {
    const L = lauxlib.luaL_newstate();
    lualib.luaL_openlibs(L);
    const exec = (code: string) => {
      if (lauxlib.luaL_dostring(L, to_luastring(code)) !== 0) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
    };
    exec(stubs('"Horde"'));
    exec(`
      frames = {}
      failWindow = false
      boxes = {}
      local function noop() end
      CreateFrame = function(kind, name)
        if kind ~= "Frame" and failWindow then error("no window") end
        if name == "TribalMarketRecipes" and failWindow then error("no window") end
        local f = { events = {}, kind = kind }
        function f:RegisterEvent(e) self.events[e] = true end
        function f:SetScript(s, fn) self[s] = fn end
        function f:SetText(t) self.text = t end
        function f:GetText() return self.text end
        function f:SetFocus() self.focused = true end
        function f:HighlightText() self.highlighted = true end
        for _, m in ipairs({ "SetSize", "SetPoint", "SetMovable", "EnableMouse", "RegisterForDrag", "SetFrameStrata", "Show", "Hide",
          "SetMultiLine", "SetAutoFocus", "SetFontObject", "SetScrollChild", "SetWidth", "SetHeight", "SetBackdrop", "SetClampedToScreen",
          "SetMaxLetters", "StartMoving", "StopMovingOrSizing", "SetAllPoints", "SetNormalFontObject" }) do f[m] = noop end
        function f:CreateFontString() return setmetatable({}, { __index = function() return noop end }) end
        frames[#frames + 1] = f
        if kind == "EditBox" then boxes[#boxes + 1] = f end
        return f
      end
      UIParent = {}
      UISpecialFrames = {}
      function fire(event, ...) for _, f in ipairs(frames) do if f.events[event] and f.OnEvent then f.OnEvent(f, event, ...) end end end
      function slash(s) SlashCmdList["TRIBALMARKET"](s) end
      function lastPrinted() return printed[#printed] end
    `);
    if (loadApi) {
      exec(`
        profession = "Alchemy"
        rows = { { "Elixirs", "header" }, { "Elixir of Lion's Strength", "optimal", 2454 }, { "Elixir of Minor Agility", "easy", 2455 } }
        GetTradeSkillLine = function() return profession end
        GetNumTradeSkills = function() return #rows end
        GetTradeSkillInfo = function(i) return rows[i][1], rows[i][2] end
        GetTradeSkillItemLink = function(i) return "|cffffffff|Hitem:" .. rows[i][3] .. ":0:0:0|h[" .. rows[i][1] .. "]|h|r" end
        UnitName = function() return "Thrall" end
        GetRealmName = function() return "Doomhammer" end
      `);
    }
    exec(read("Format.lua"));
    exec(DATA);
    exec(setup);
    exec(read("Core.lua"));
    exec(script);
    const out: string[] = [];
    for (let i = 1; i <= lua.lua_gettop(L); i++) out.push(to_jsstring(lua.lua_tostring(L, i)));
    return out;
  }

  it("records a profession window and shows the code for the character", () => {
    const [printed, text, focused, highlighted] = game("", `
      fire("TRADE_SKILL_SHOW"); slash("recipes")
      return lastPrinted(), boxes[1].text, tostring(boxes[1].focused), tostring(boxes[1].highlighted)`);
    expect(printed).toBe("Tribal Market: 2 recipes in 1 professions.");
    expect(text).toBe("TM1;Alchemy;2454,2455");
    expect([focused, highlighted]).toEqual(["true", "true"]);
  });

  it("asks to open a profession window when nothing is recorded, and opens nothing", () => {
    const [printed, boxes] = game("", `profession = "UNKNOWN"; slash(" Recipes "); return lastPrinted(), #boxes`);
    expect(printed).toBe("Tribal Market: open a profession window first, then type /tm recipes again.");
    expect(boxes).toBe("0");
  });

  it("keeps the stored list when a later scan finds nothing", () => {
    const [printed, text] = game("", `
      fire("TRADE_SKILL_SHOW"); local keep = rows; rows = {}; fire("TRADE_SKILL_UPDATE")
      rows = { { "Elixirs", "header" } }; fire("TRADE_SKILL_UPDATE")
      profession = "UNKNOWN"; rows = keep; fire("TRADE_SKILL_UPDATE")
      slash("recipes"); return lastPrinted(), boxes[1].text`);
    expect(printed).toBe("Tribal Market: 2 recipes in 1 professions.");
    expect(text).toBe("TM1;Alchemy;2454,2455");
  });

  it("keeps earlier ids when a later scan lists only a subset", () => {
    const [text] = game("", `
      fire("TRADE_SKILL_SHOW"); rows = { { "Elixirs", "header" }, { "Z", "easy", 2455 } }; fire("TRADE_SKILL_UPDATE")
      slash("recipes"); return boxes[1].text`);
    expect(text).toBe("TM1;Alchemy;2454,2455");
  });

  it("adds new ids to the stored set", () => {
    const [text] = game("", `
      fire("TRADE_SKILL_SHOW"); rows = { { "Z", "easy", 2332 } }; fire("TRADE_SKILL_UPDATE")
      slash("recipes"); return boxes[1].text`);
    expect(text).toBe("TM1;Alchemy;2332,2454,2455");
  });

  it.each(["IsTradeSkillLinked", "IsTradeSkillGuild"])("records nothing from a window where %s is true", (fn) => {
    const [printed] = game(`${fn} = function() return true end`, `fire("TRADE_SKILL_SHOW"); slash("recipes"); return lastPrinted()`);
    expect(printed).toBe("Tribal Market: open a profession window first, then type /tm recipes again.");
  });

  it("records when the linked and guild checks say no or do not exist", () => {
    const [a] = game("IsTradeSkillLinked = function() return false end; IsTradeSkillGuild = function() return nil end",
      `fire("TRADE_SKILL_SHOW"); slash("recipes"); return lastPrinted()`);
    expect(a).toBe("Tribal Market: 2 recipes in 1 professions.");
  });

  it("accumulates professions in alphabetical order", () => {
    const [printed, text] = game("", `
      fire("TRADE_SKILL_SHOW"); profession = "Cooking"; rows = { { "Stew", "easy", 2538 } }; fire("TRADE_SKILL_SHOW")
      slash("recipes"); return lastPrinted(), boxes[1].text`);
    expect(printed).toBe("Tribal Market: 3 recipes in 2 professions.");
    expect(text).toBe("TM1;Alchemy;2454,2455|TM1;Cooking;2538");
  });

  it("keeps two characters apart", () => {
    const [printed, text] = game("", `
      fire("TRADE_SKILL_SHOW")
      UnitName = function() return "Jaina" end
      profession = "Cooking"; rows = { { "Stew", "easy", 2538 } }; fire("TRADE_SKILL_SHOW")
      slash("recipes"); return lastPrinted(), boxes[1].text`);
    expect(printed).toBe("Tribal Market: 1 recipes in 1 professions.");
    expect(text).toBe("TM1;Cooking;2538");
  });

  it("skips a row whose item link is nil or has no item id", () => {
    const [text] = game("", `
      rows[3][3] = 0
      GetTradeSkillItemLink = function(i) if i == 2 then return "|Hitem:2454:0|h" elseif i == 3 then return "|Henchant:5|h" end end
      fire("TRADE_SKILL_SHOW"); slash("recipes"); return boxes[1].text`);
    expect(text).toBe("TM1;Alchemy;2454");
  });

  it("does not raise out of the handler when the API raises, and /tm debug shows the error and the count", () => {
    const [before, after] = game("", `
      GetTradeSkillInfo = function() error("boom") end
      fire("TRADE_SKILL_SHOW"); slash("debug"); local a = lastPrinted()
      GetTradeSkillInfo = function(i) return rows[i][1], rows[i][2] end
      fire("TRADE_SKILL_UPDATE"); slash("debug"); return a, lastPrinted()`);
    expect(before).toMatch(/last error=.*boom.*, recipes=0, api=classic$/);
    expect(after).toMatch(/, recipes=2, api=classic$/);
  });

  it("prints the code to chat when the window cannot be created", () => {
    const [printed] = game("", `fire("TRADE_SKILL_SHOW"); failWindow = true; slash("recipes"); return table.concat(printed, "\\n")`);
    expect(printed).toContain("TM1;Alchemy;2454,2455");
  });

  it("loads and behaves as before with no trade skill functions", () => {
    const [status, recipesLine, debugLine] = game("", `
      fire("TRADE_SKILL_SHOW"); slash(""); local a = lastPrinted(); slash("recipes"); local b = lastPrinted(); slash("debug")
      return a, b, lastPrinted()`, false);
    expect(status).toBe("Tribal Market: 1 items, data 3h old");
    expect(recipesLine).toBe("Tribal Market: open a profession window first, then type /tm recipes again.");
    expect(debugLine).toMatch(/recipes=0, api=none$/);
  });
});

describe("Core.lua recipes through the modern profession API", () => {
  function game(setup: string, script: string): string[] {
    const L = lauxlib.luaL_newstate();
    lualib.luaL_openlibs(L);
    const exec = (code: string) => {
      if (lauxlib.luaL_dostring(L, to_luastring(code)) !== 0) throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
    };
    exec(stubs('"Horde"'));
    exec(`
      frames = {}
      boxes = {}
      local function noop() end
      CreateFrame = function(kind)
        local f = { events = {}, kind = kind }
        function f:RegisterEvent(e) self.events[e] = true end
        function f:SetScript(s, fn) self[s] = fn end
        function f:SetText(t) self.text = t end
        function f:GetText() return self.text end
        for _, m in ipairs({ "SetSize", "SetPoint", "SetMovable", "EnableMouse", "RegisterForDrag", "SetFrameStrata", "Show", "Hide",
          "SetMultiLine", "SetAutoFocus", "SetFontObject", "SetScrollChild", "SetWidth", "SetHeight", "SetBackdrop", "SetClampedToScreen",
          "SetMaxLetters", "StartMoving", "StopMovingOrSizing", "SetAllPoints", "SetNormalFontObject", "SetFocus", "HighlightText" }) do f[m] = noop end
        function f:CreateFontString() return setmetatable({}, { __index = function() return noop end }) end
        frames[#frames + 1] = f
        if kind == "EditBox" then boxes[#boxes + 1] = f end
        return f
      end
      UIParent = {}
      UISpecialFrames = {}
      function fire(event, ...) for _, f in ipairs(frames) do if f.events[event] and f.OnEvent then f.OnEvent(f, event, ...) end end end
      function slash(s) SlashCmdList["TRIBALMARKET"](s) end
      function lastPrinted() return printed[#printed] end
      UnitName = function() return "Thrall" end
      GetRealmName = function() return "Doomhammer" end
      base = "Engineering"
      learned = { [1] = true, [2] = true, [3] = false }
      items = { [1] = 4357, [2] = 4358, [3] = 4359 }
      C_TradeSkillUI = {
        GetBaseProfessionInfo = function() return { professionName = base } end,
        GetAllRecipeIDs = function() return { 1, 2, 3 } end,
        GetRecipeInfo = function(id) return { name = "R" .. id, learned = learned[id] } end,
        GetRecipeSchematic = function(id) return { outputItemID = items[id] } end,
      }
    `);
    exec(read("Format.lua"));
    exec(DATA);
    exec(setup);
    exec(read("Core.lua"));
    exec(script);
    const out: string[] = [];
    for (let i = 1; i <= lua.lua_gettop(L); i++) out.push(to_jsstring(lua.lua_tostring(L, i)));
    return out;
  }
  const NONE = "Tribal Market: open a profession window first, then type /tm recipes again.";

  it("records learned recipes after TRADE_SKILL_LIST_UPDATE", () => {
    const [printed, text] = game("", `fire("TRADE_SKILL_LIST_UPDATE"); slash("recipes"); return lastPrinted(), boxes[1].text`);
    expect(printed).toBe("Tribal Market: 2 recipes in 1 professions.");
    expect(text).toBe("TM1;Engineering;4357,4358");
  });

  it("records on TRADE_SKILL_DATA_SOURCE_CHANGED too", () => {
    const [text] = game("", `fire("TRADE_SKILL_DATA_SOURCE_CHANGED"); slash("recipes"); return boxes[1].text`);
    expect(text).toBe("TM1;Engineering;4357,4358");
  });

  it("scans on /tm recipes when no event was caught", () => {
    const [printed, text] = game("", `slash("recipes"); return lastPrinted(), boxes[1].text`);
    expect(printed).toBe("Tribal Market: 2 recipes in 1 professions.");
    expect(text).toBe("TM1;Engineering;4357,4358");
  });

  it("skips a recipe without outputItemID or whose schematic raises", () => {
    const [text, debugLine] = game("", `
      items[1] = nil
      C_TradeSkillUI.GetRecipeSchematic = function(id) if id == 2 then error("boom") end return { outputItemID = items[id] } end
      learned[3] = true; items[3] = 4359
      fire("TRADE_SKILL_LIST_UPDATE"); slash("recipes"); local t = boxes[1].text; slash("debug"); return t, lastPrinted()`);
    expect(text).toBe("TM1;Engineering;4359");
    expect(debugLine).toContain("last error=none");
  });

  it.each([["IsTradeSkillLinked", "true"], ["IsTradeSkillGuild", "true"], ["IsNPCCrafting", "true"], ["IsNPCCrafting", "1"]])(
    "records nothing when %s returns %s", (fn, value) => {
      const [printed, count] = game(`C_TradeSkillUI.${fn} = function() return ${value} end`,
        `fire("TRADE_SKILL_LIST_UPDATE"); slash("recipes"); return lastPrinted(), #boxes`);
      expect(printed).toBe(NONE);
      expect(count).toBe("0");
    });

  it("records when the foreign-window checks say false, 0 or raise", () => {
    const [printed] = game(`C_TradeSkillUI.IsTradeSkillLinked = function() return false end
      C_TradeSkillUI.IsTradeSkillGuild = function() return 0 end
      C_TradeSkillUI.IsNPCCrafting = function() error("x") end`, `slash("recipes"); return lastPrinted()`);
    expect(printed).toBe("Tribal Market: 2 recipes in 1 professions.");
  });

  it("records nothing without a profession name", () => {
    const [printed] = game(`C_TradeSkillUI.GetBaseProfessionInfo = function() return nil end`, `slash("recipes"); return lastPrinted()`);
    expect(printed).toBe(NONE);
  });

  it("mismatch guard: another profession's recipes are not recorded", () => {
    const [printed] = game(`C_TradeSkillUI.GetProfessionInfoByRecipeID = function() return { professionName = "Alchemy", parentProfessionName = "Alchemy" } end`,
      `fire("TRADE_SKILL_LIST_UPDATE"); slash("recipes"); return lastPrinted()`);
    expect(printed).toBe(NONE);
  });

  it("mismatch guard: a sub-profession of the base name is recorded", () => {
    const [text] = game(`C_TradeSkillUI.GetProfessionInfoByRecipeID = function() return { professionName = "Classic Engineering", parentProfessionName = "Engineering" } end`,
      `slash("recipes"); return boxes[1].text`);
    expect(text).toBe("TM1;Engineering;4357,4358");
  });

  it("merges: a later scan with fewer learned recipes keeps earlier ids", () => {
    const [text] = game("", `
      fire("TRADE_SKILL_LIST_UPDATE"); learned[2] = false; items[1] = 4400; fire("TRADE_SKILL_LIST_UPDATE")
      slash("recipes"); return boxes[1].text`);
    expect(text).toBe("TM1;Engineering;4357,4358,4400");
  });

  it("falls back to the classic path when GetAllRecipeIDs is missing", () => {
    const [printed, text, debugLine] = game(`
      C_TradeSkillUI.GetAllRecipeIDs = nil
      GetTradeSkillLine = function() return "Alchemy" end
      GetNumTradeSkills = function() return 1 end
      GetTradeSkillInfo = function() return "X", "easy" end
      GetTradeSkillItemLink = function() return "|Hitem:2454:0|h" end`,
      `fire("TRADE_SKILL_SHOW"); slash("recipes"); local p, t = lastPrinted(), boxes[1].text; slash("debug"); return p, t, lastPrinted()`);
    expect(printed).toBe("Tribal Market: 1 recipes in 1 professions.");
    expect(text).toBe("TM1;Alchemy;2454");
    expect(debugLine).toMatch(/api=classic$/);
  });

  it("/tm debug names the modern API", () => {
    const [debugLine] = game("", `slash("debug"); return lastPrinted()`);
    expect(debugLine).toMatch(/recipes=0, api=modern$/);
  });
});
