-- Pure formatting and verdict logic for Tribal Market. No WoW API calls, so it can be tested outside the game.
-- Written for Lua 5.1 (the game client); also valid in 5.3.

TribalMarket_Format = {}

local DAYS = { "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun" }
local DEFAULT_GOOD = 0.10
local DEFAULT_BAD = -0.10
local DEFAULT_STALE_HOURS = 24

local function isNumber(v)
  return type(v) == "number" and v == v
end

local function round(x)
  return math.floor(x + 0.5)
end

-- Copper as gold/silver/copper: at most two parts, starting at the largest non-zero unit, zero parts omitted.
function TribalMarket_Format.Money(copper)
  local rest = round(math.abs(copper))
  local units = { { 10000, "g" }, { 100, "s" }, { 1, "c" } }
  local parts = {}
  local first
  for i = 1, 3 do
    local n = math.floor(rest / units[i][1])
    rest = rest - n * units[i][1]
    parts[i] = n
    if first == nil and n > 0 then first = i end
  end
  if first == nil then return "0c" end
  local text = {}
  for i = first, math.min(first + 1, 3) do
    if parts[i] > 0 then
      text[#text + 1] = string.format("%d", parts[i]) .. units[i][2]
    end
  end
  local result = table.concat(text, " ")
  if copper < 0 then result = "-" .. result end
  return result
end

-- Block index 0..55 (day * 8 + three-hour block, Monday = 0) as "Sun 18-21"; nil when not a valid block.
function TribalMarket_Format.BlockLabel(block)
  if not isNumber(block) or block ~= math.floor(block) or block < 0 or block > 55 then
    return nil
  end
  local day = math.floor(block / 8)
  local from = (block - day * 8) * 3
  return string.format("%s %02d-%02d", DAYS[day + 1], from, from + 3)
end

local function span(nowSeconds, thenSeconds)
  local seconds = nowSeconds - thenSeconds
  if seconds < 0 then seconds = 0 end
  if seconds < 3600 then
    return string.format("%dm", math.floor(seconds / 60))
  elseif seconds < 48 * 3600 then
    return string.format("%dh", math.floor(seconds / 3600))
  end
  return string.format("%dd", math.floor(seconds / 86400))
end

-- Time between two Unix-second timestamps: "45m old", "3h old", "2d old". A negative span counts as zero.
function TribalMarket_Format.Age(nowSeconds, thenSeconds)
  return span(nowSeconds, thenSeconds) .. " old"
end

-- Price against median at a threshold fraction (0.10 = 10% above the median). Whole-percent thresholds use integer
-- arithmetic so a price exactly on the boundary is not missed by floating-point rounding.
local function atLeast(m, n, fraction)
  local percent = round(fraction * 100)
  if math.abs(fraction * 100 - percent) < 1e-9 then
    return m * 100 >= n * (100 + percent)
  end
  return (m - n) / n >= fraction
end

local function atMost(m, n, fraction)
  local percent = round(fraction * 100)
  if math.abs(fraction * 100 - percent) < 1e-9 then
    return m * 100 <= n * (100 + percent)
  end
  return (m - n) / n <= fraction
end

local function formatPct(m, n)
  local percent = round((m - n) / n * 100)
  if percent == 0 then return "0%" end
  return (percent > 0 and "+" or "") .. string.format("%d", percent) .. "%"
end

-- Timestamp the data describes: the snapshot, else the time the file was generated.
function TribalMarket_Format.DataTime(data)
  if type(data) ~= "table" then return nil end
  if isNumber(data.snapshotAt) then return data.snapshotAt end
  if isNumber(data.generatedAt) then return data.generatedAt end
  return nil
end

-- True when the data names a faction and the character is known to be of another one. An older file without
-- `faction`, or an unknown character faction (nil), is not "other".
function TribalMarket_Format.ForOtherFaction(data, playerFaction)
  return type(data) == "table" and type(data.faction) == "string"
    and type(playerFaction) == "string" and playerFaction ~= data.faction
end

local NO_DATA = "Tribal Market: no data yet. Run the sync script."

-- The /tribalmarket message: item count and data age, which faction the data is for, or that there is none.
function TribalMarket_Format.Status(data, nowSeconds, playerFaction)
  if type(data) ~= "table" or type(data.items) ~= "table" then return NO_DATA end
  if TribalMarket_Format.ForOtherFaction(data, playerFaction) then
    return "Tribal Market: data is for " .. data.faction .. " characters."
  end
  local count = 0
  for _ in pairs(data.items) do count = count + 1 end
  local dataTime = TribalMarket_Format.DataTime(data)
  local age = dataTime and TribalMarket_Format.Age(nowSeconds, dataTime) or "age unknown"
  return "Tribal Market: " .. count .. " items, data " .. age
end

-- Tooltip lines for an item: line1, line2 (or the single stale line), or nil when there is nothing to say.
-- playerFaction (UnitFactionGroup("player"), may be nil): nothing is said to a character of another faction.
-- scan (optional): { price = lowest buyout in copper from the player's own Auctionator scan, at = Unix seconds of that scan }.
-- It replaces the snapshot price only when it is more than an hour newer than the snapshot time and the item has a lowest-buyout norm (nl), so
-- a lowest buyout is only ever compared with the median of lowest buyouts. Otherwise the output is the same as without it.
function TribalMarket_Format.Lines(data, itemId, nowSeconds, playerFaction, scan)
  if type(data) ~= "table" or type(data.items) ~= "table" then return nil end
  if TribalMarket_Format.ForOtherFaction(data, playerFaction) then return nil end
  local item = data.items[itemId]
  if type(item) ~= "table" or not isNumber(item.m) or not isNumber(item.n) or item.n <= 0 then return nil end
  local dataTime = TribalMarket_Format.DataTime(data)
  if dataTime == nil then return nil end

  local age = TribalMarket_Format.Age(nowSeconds, dataTime)
  local staleHours = isNumber(data.staleHours) and data.staleHours or DEFAULT_STALE_HOURS
  if nowSeconds - dataTime > staleHours * 3600 then
    return "AH data is " .. age .. ". Run the sync script."
  end

  local good = isNumber(data.good) and data.good or DEFAULT_GOOD
  local bad = isNumber(data.bad) and data.bad or DEFAULT_BAD
  local price, norm, suffix = item.m, item.n, ""
  -- The snapshot time is the start of its hour bucket; the snapshot itself can be up to an hour later, so only a scan
  -- more than an hour after it is certainly newer.
  if type(scan) == "table" and isNumber(item.nl) and item.nl > 0 and isNumber(scan.price) and scan.price < math.huge
    and isNumber(scan.at) and scan.at > dataTime + 3600 then
    local scanPrice = math.floor(scan.price)
    if scanPrice > 0 then
      price, norm, suffix = scanPrice, item.nl, "  · your scan"
    end
  end
  local verdict = "normal"
  if atLeast(price, norm, good) then
    verdict = "good time to sell"
  elseif atMost(price, norm, bad) then
    verdict = "bad time to sell"
  end
  local line1 = "AH: " .. TribalMarket_Format.Money(price) .. "  (" .. formatPct(price, norm) .. " vs norm)  " .. verdict .. suffix

  local peak = TribalMarket_Format.BlockLabel(item.b)
  local dip = TribalMarket_Format.BlockLabel(item.w)
  local pattern = "No clear weekly pattern"
  if peak and dip then
    pattern = "Peaks " .. peak .. ", dips " .. dip
  end
  return line1, pattern .. "  · data " .. age
end

-- The import code for the website's Crafts page: "TM1;<profession>;<id>,<id>,…" groups joined by "|".
-- professions is { [name] = { [itemId] = true, … }, … }. Names lose ";" and "|"; ids that are not positive integers
-- are ignored. Professions are sorted by name and ids ascending. Returns nil when there is no profession to write.
function TribalMarket_Format.RecipeCode(professions)
  if type(professions) ~= "table" then return nil end
  local names = {}
  for name in pairs(professions) do
    if type(name) == "string" then names[#names + 1] = name end
  end
  table.sort(names)
  local groups = {}
  for _, name in ipairs(names) do
    local clean = string.gsub(name, "[;|]", "")
    local ids = {}
    if clean ~= "" and type(professions[name]) == "table" then
      for id in pairs(professions[name]) do
        if type(id) == "number" and id > 0 and id == math.floor(id) and id < math.huge then ids[#ids + 1] = id end
      end
    end
    table.sort(ids)
    for i = 1, #ids do ids[i] = string.format("%d", ids[i]) end
    if clean ~= "" then groups[#groups + 1] = "TM1;" .. clean .. ";" .. table.concat(ids, ",") end
  end
  if #groups == 0 then return nil end
  return table.concat(groups, "|")
end
