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
