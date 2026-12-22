-- Adds Tribal Market price verdict lines to item tooltips and provides /tribalmarket.

local COLOR_R, COLOR_G, COLOR_B = 0.6, 0.8, 1.0
local ID_R, ID_G, ID_B = 0.6, 0.6, 0.6
local NO_DATA = "Tribal Market: no data yet. Run the sync script."

local function now()
  if GetServerTime then return GetServerTime() end
  return time()
end

-- "Horde", "Alliance", "Neutral", or nil when the API is missing or does not answer (then the lines are shown).
local function playerFaction()
  if not UnitFactionGroup then return nil end
  local ok, faction = pcall(UnitFactionGroup, "player")
  if ok and type(faction) == "string" then return faction end
  return nil
end

-- The player's own Auctionator scans. Auctionator's price for an item is the lowest buyout it last recorded for it.
-- Auctionator's database persists across sessions and a search or browse batch only rewrites the items in it, so
-- "a scan happened" says nothing about one item: we hook the database's price write and remember, per database key
-- (the plain item id), when this session last saw Auctionator record a price for it. Prices written before the hook
-- get no time and are never presented as a scan. (SetPrice(self, dbKey, buyoutPrice, available), Auctionator 360.)
local CALLER_ID = "TribalMarket"
local seenAt = {}
local hookedDatabase = nil

-- Hooks the current Auctionator.Database once (again if Auctionator replaces it). Cheap to call; any failure leaves it unhooked.
local function ensureHook()
  pcall(function()
    local db = Auctionator.Database
    if db == hookedDatabase or type(db) ~= "table" or type(db.SetPrice) ~= "function" or type(hooksecurefunc) ~= "function" then return end
    -- Runs inside Auctionator's scan: nothing here may raise into it.
    hooksecurefunc(db, "SetPrice", function(_, dbKey)
      pcall(function()
        if type(dbKey) == "string" then seenAt[dbKey] = now() end
      end)
    end)
    hookedDatabase = db
  end)
end

-- { price, at } when Auctionator has a positive price for the item, last seen today, and we saw it recorded this session; else nil.
local function scanFor(itemId)
  ensureHook()
  local at = seenAt[tostring(itemId)]
  if not at then return nil end
  local ok, price, age = pcall(function()
    local v1 = Auctionator.API.v1
    if type(v1.GetAuctionPriceByItemID) ~= "function" or type(v1.GetAuctionAgeByItemID) ~= "function" then return nil end
    return v1.GetAuctionPriceByItemID(CALLER_ID, itemId), v1.GetAuctionAgeByItemID(CALLER_ID, itemId)
  end)
  if ok and type(price) == "number" and price > 0 and age == 0 then
    return { price = price, at = at }
  end
  return nil
end

if CreateFrame then
  local ok, frame = pcall(CreateFrame, "Frame")
  if ok and type(frame) == "table" and frame.RegisterEvent and frame.SetScript then
    frame:RegisterEvent("PLAYER_LOGIN")
    frame:SetScript("OnEvent", function(self, event)
      if event == "PLAYER_LOGIN" then ensureHook() end
    end)
  end
end

local function itemIdFromLink(link)
  if type(link) ~= "string" then return nil end
  local id = string.match(link, "item:(%d+)")
  return id and tonumber(id) or nil
end

local function itemIdFor(tooltip, tooltipData)
  if type(tooltipData) == "table" and type(tooltipData.id) == "number" then
    return tooltipData.id
  end
  if tooltip and tooltip.GetItem then
    local _, link = tooltip:GetItem()
    return itemIdFromLink(link)
  end
  return nil
end

-- What the tooltip hook has done this session, for /tm debug.
local debug = { hook = "none", calls = 0, shown = 0, lastItem = nil, lastError = nil }

-- once: guard against adding twice to the same tooltip contents. Only the older OnTooltipSetItem hook needs it (it can
-- fire more than once per tooltip); the tooltip data processor calls once per build, and a guard there would hide the
-- lines for good on a client that rebuilds a tooltip without running OnTooltipCleared.
local function addLines(tooltip, tooltipData, once)
  if once and tooltip.TribalMarket_added then return end
  if not (TribalMarket_Format and tooltip.AddLine) then return end
  local id = itemIdFor(tooltip, tooltipData)
  debug.lastItem = id
  if not id then return end
  local line1, line2 = TribalMarket_Format.Lines(TribalMarket_Data, id, now(), playerFaction(), scanFor(id))
  -- The item ID is shown on every item, with or without price data.
  local idLine = TribalMarket_Format.IdLine and TribalMarket_Format.IdLine(id)
  if not line1 and not idLine then return end
  if once then tooltip.TribalMarket_added = true end
  if line1 then
    tooltip:AddLine(line1, COLOR_R, COLOR_G, COLOR_B)
  end
  if line2 then
    tooltip:AddLine(line2, COLOR_R, COLOR_G, COLOR_B)
  end
  if idLine then
    tooltip:AddLine(idLine, ID_R, ID_G, ID_B)
  end
  debug.shown = debug.shown + 1
  if tooltip.Show then tooltip:Show() end
end

local function safeAddLines(tooltip, tooltipData, once)
  if type(tooltip) ~= "table" then return end
  debug.calls = debug.calls + 1
  local ok, err = pcall(addLines, tooltip, tooltipData, once)
  if not ok then debug.lastError = tostring(err) end
end

local function resetOnClear(tooltip)
  if tooltip and tooltip.HookScript then
    tooltip:HookScript("OnTooltipCleared", function(self) self.TribalMarket_added = nil end)
  end
end

if TooltipDataProcessor and TooltipDataProcessor.AddTooltipPostCall and Enum and Enum.TooltipDataType and Enum.TooltipDataType.Item then
  -- Same mechanism Auctionator uses on this client.
  TooltipDataProcessor.AddTooltipPostCall(Enum.TooltipDataType.Item, function(tooltip, tooltipData)
    if tooltip == GameTooltip or tooltip == ItemRefTooltip then
      safeAddLines(tooltip, tooltipData, false)
    end
  end)
  debug.hook = "processor"
else
  resetOnClear(GameTooltip)
  resetOnClear(ItemRefTooltip)
  for _, tooltip in ipairs({ GameTooltip, ItemRefTooltip }) do
    if tooltip and tooltip.HookScript then
      tooltip:HookScript("OnTooltipSetItem", function(self) safeAddLines(self, nil, true) end)
      debug.hook = "script"
    end
  end
end

SLASH_TRIBALMARKET1 = "/tribalmarket"
SLASH_TRIBALMARKET2 = "/tm"
SlashCmdList["TRIBALMARKET"] = function(arg)
  if type(arg) == "string" and string.lower((string.gsub(arg, "%s+", ""))) == "debug" then
    print("Tribal Market debug: hook=" .. debug.hook .. ", calls=" .. debug.calls .. ", shown=" .. debug.shown
      .. ", last item=" .. tostring(debug.lastItem or "none") .. ", last error=" .. tostring(debug.lastError or "none"))
    return
  end
  local ok, message = pcall(function()
    return TribalMarket_Format.Status(TribalMarket_Data, now(), playerFaction())
  end)
  print(ok and message or NO_DATA)
end
