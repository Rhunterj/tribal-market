-- Adds Tribal Market price verdict lines to item tooltips and provides /tribalmarket.

local COLOR_R, COLOR_G, COLOR_B = 0.6, 0.8, 1.0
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

local function addLines(tooltip, tooltipData)
  if tooltip.TribalMarket_added then return end
  if not (TribalMarket_Format and tooltip.AddLine) then return end
  local id = itemIdFor(tooltip, tooltipData)
  if not id then return end
  local line1, line2 = TribalMarket_Format.Lines(TribalMarket_Data, id, now(), playerFaction())
  if not line1 then return end
  tooltip.TribalMarket_added = true
  tooltip:AddLine(line1, COLOR_R, COLOR_G, COLOR_B)
  if line2 then
    tooltip:AddLine(line2, COLOR_R, COLOR_G, COLOR_B)
  end
  if tooltip.Show then tooltip:Show() end
end

local function safeAddLines(tooltip, tooltipData)
  if type(tooltip) ~= "table" then return end
  pcall(addLines, tooltip, tooltipData)
end

local function resetOnClear(tooltip)
  if tooltip and tooltip.HookScript then
    tooltip:HookScript("OnTooltipCleared", function(self) self.TribalMarket_added = nil end)
  end
end

resetOnClear(GameTooltip)
resetOnClear(ItemRefTooltip)

if TooltipDataProcessor and TooltipDataProcessor.AddTooltipPostCall and Enum and Enum.TooltipDataType and Enum.TooltipDataType.Item then
  -- Same mechanism Auctionator uses on this client.
  TooltipDataProcessor.AddTooltipPostCall(Enum.TooltipDataType.Item, function(tooltip, tooltipData)
    if tooltip == GameTooltip or tooltip == ItemRefTooltip then
      safeAddLines(tooltip, tooltipData)
    end
  end)
else
  for _, tooltip in ipairs({ GameTooltip, ItemRefTooltip }) do
    if tooltip and tooltip.HookScript then
      tooltip:HookScript("OnTooltipSetItem", function(self) safeAddLines(self, nil) end)
    end
  end
end

SLASH_TRIBALMARKET1 = "/tribalmarket"
SLASH_TRIBALMARKET2 = "/tm"
SlashCmdList["TRIBALMARKET"] = function()
  local ok, message = pcall(function()
    return TribalMarket_Format.Status(TribalMarket_Data, now(), playerFaction())
  end)
  print(ok and message or NO_DATA)
end
