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

-- What the hooks have done this session, for /tm debug.
local debug = { hook = "none", calls = 0, shown = 0, lastItem = nil, lastError = nil }

local function itemIdFromLink(link)
  if type(link) ~= "string" then return nil end
  local id = string.match(link, "item:(%d+)")
  return id and tonumber(id) or nil
end

-- Known recipes: TribalMarket_Known[character .. "-" .. realm][profession name] = { [crafted item id] = true, … }.
local function characterKey()
  local name, realm = "?", "?"
  if UnitName then
    local ok, v = pcall(UnitName, "player")
    if ok and type(v) == "string" and v ~= "" then name = v end
  end
  if GetRealmName then
    local ok, v = pcall(GetRealmName)
    if ok and type(v) == "string" and v ~= "" then realm = v end
  end
  return name .. "-" .. realm
end

-- The current character's professions as { [name] = { [id] = true } }, how many ids there are in all and how many
-- professions; nil when empty.
local function knownForCharacter()
  local mine = type(TribalMarket_Known) == "table" and TribalMarket_Known[characterKey()]
  if type(mine) ~= "table" then return nil, 0, 0 end
  local professions, ids, count = {}, 0, 0
  for name, set in pairs(mine) do
    if type(name) == "string" and type(set) == "table" then
      professions[name] = set
      count = count + 1
      for _ in pairs(set) do ids = ids + 1 end
    end
  end
  if count == 0 then return nil, 0, 0 end
  return professions, ids, count
end

-- Merges a set of crafted item ids into the current character's stored set for a profession; writes nothing when empty.
local function storeKnown(name, set)
  if next(set) == nil then return end
  if type(TribalMarket_Known) ~= "table" then TribalMarket_Known = {} end
  local key = characterKey()
  if type(TribalMarket_Known[key]) ~= "table" then TribalMarket_Known[key] = {} end
  -- Merge, never replace: the window may list only a subset (collapsed headers, search, "have materials").
  local stored = TribalMarket_Known[key][name]
  if type(stored) ~= "table" then stored = {}; TribalMarket_Known[key][name] = stored end
  for id in pairs(set) do stored[id] = true end
end

-- Reads the open profession window (classic trade skill API; every call guarded) and merges what it lists into that profession's set.
local function scanClassic()
  if not (GetTradeSkillLine and GetNumTradeSkills and GetTradeSkillInfo and GetTradeSkillItemLink) then return end
  local name = GetTradeSkillLine()
  if type(name) ~= "string" or name == "" or name == "UNKNOWN" then return end
  -- Someone else's (linked or guild) profession window is not this character's recipes.
  if IsTradeSkillLinked and IsTradeSkillLinked() then return end
  if IsTradeSkillGuild and IsTradeSkillGuild() then return end
  local set = {}
  for i = 1, GetNumTradeSkills() or 0 do
    local _, kind = GetTradeSkillInfo(i)
    if kind ~= "header" then
      local id = itemIdFromLink(GetTradeSkillItemLink(i))
      if id and id > 0 then set[id] = true end
    end
  end
  storeKnown(name, set)
end

local function modernApi()
  local api = C_TradeSkillUI
  if type(api) == "table" and type(api.GetAllRecipeIDs) == "function" and type(api.GetRecipeInfo) == "function"
    and type(api.GetBaseProfessionInfo) == "function" then
    return api
  end
  return nil
end

-- True when a boolean-ish API reports true or a non-zero number; a missing or failing function counts as no.
local function reports(api, fn)
  if type(api[fn]) ~= "function" then return false end
  local ok, v = pcall(api[fn])
  return ok and (v == true or (type(v) == "number" and v ~= 0))
end

local function nonEmpty(v) return type(v) == "string" and v ~= "" end

-- Modern profession window (C_TradeSkillUI): every call guarded.
local function scanModern(api)
  if reports(api, "IsTradeSkillLinked") or reports(api, "IsTradeSkillGuild") or reports(api, "IsNPCCrafting") then return end
  local ok, base = pcall(api.GetBaseProfessionInfo)
  local name = ok and type(base) == "table" and base.professionName
  if not nonEmpty(name) then return end
  local okIds, ids = pcall(api.GetAllRecipeIDs)
  if not okIds or type(ids) ~= "table" or ids[1] == nil then return end
  -- Right after switching professions the list can still hold the previous profession's recipes.
  if type(api.GetProfessionInfoByRecipeID) == "function" then
    local okInfo, info = pcall(api.GetProfessionInfoByRecipeID, ids[1])
    if okInfo and type(info) == "table" and nonEmpty(info.professionName) and nonEmpty(info.parentProfessionName) then
      local function matches(v) return v == name or string.find(v, name, 1, true) ~= nil end
      if not matches(info.professionName) and not matches(info.parentProfessionName) then return end
    end
  end
  local set = {}
  for _, recipeId in ipairs(ids) do
    local okRecipe, recipe = pcall(api.GetRecipeInfo, recipeId)
    if okRecipe and type(recipe) == "table" and recipe.learned == true and type(api.GetRecipeSchematic) == "function" then
      local okSchematic, schematic = pcall(api.GetRecipeSchematic, recipeId, false)
      local id = okSchematic and type(schematic) == "table" and schematic.outputItemID
      if type(id) == "number" and id > 0 and id == math.floor(id) then set[id] = true end
    end
  end
  storeKnown(name, set)
end

local function scanTradeSkill()
  local api = modernApi()
  if api then return scanModern(api) end
  return scanClassic()
end

local function scanProtected()
  local scanned, err = pcall(scanTradeSkill)
  if not scanned then debug.lastError = tostring(err) end
end

local function apiKind()
  if modernApi() then return "modern" end
  if GetTradeSkillLine and GetNumTradeSkills and GetTradeSkillInfo and GetTradeSkillItemLink then return "classic" end
  return "none"
end

if CreateFrame then
  local ok, frame = pcall(CreateFrame, "Frame")
  if ok and type(frame) == "table" and frame.RegisterEvent and frame.SetScript then
    frame:RegisterEvent("PLAYER_LOGIN")
    pcall(frame.RegisterEvent, frame, "TRADE_SKILL_SHOW")
    pcall(frame.RegisterEvent, frame, "TRADE_SKILL_UPDATE")
    pcall(frame.RegisterEvent, frame, "TRADE_SKILL_LIST_UPDATE")
    pcall(frame.RegisterEvent, frame, "TRADE_SKILL_DATA_SOURCE_CHANGED")
    frame:SetScript("OnEvent", function(self, event)
      if event == "PLAYER_LOGIN" then
        ensureHook()
      elseif event == "TRADE_SKILL_SHOW" or event == "TRADE_SKILL_UPDATE" or event == "TRADE_SKILL_LIST_UPDATE"
        or event == "TRADE_SKILL_DATA_SOURCE_CHANGED" then
        scanProtected()
      end
    end)
  end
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
  if not line1 then return end
  if once then tooltip.TribalMarket_added = true end
  tooltip:AddLine(line1, COLOR_R, COLOR_G, COLOR_B)
  if line2 then
    tooltip:AddLine(line2, COLOR_R, COLOR_G, COLOR_B)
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

local recipeWindow = nil

-- A movable window with the code in a selected edit box. Raises when the client lacks what it needs.
local function showRecipeWindow(code)
  if not recipeWindow then
    local frame
    for _, template in ipairs({ "BasicFrameTemplateWithInset", "BackdropTemplate" }) do
      local ok, f = pcall(CreateFrame, "Frame", "TribalMarketRecipes", UIParent, template)
      if ok and type(f) == "table" then frame = f; break end
    end
    if not frame then frame = CreateFrame("Frame", "TribalMarketRecipes", UIParent) end
    frame:SetSize(520, 150)
    frame:SetPoint("CENTER")
    frame:SetFrameStrata("DIALOG")
    frame:SetMovable(true)
    frame:EnableMouse(true)
    frame:RegisterForDrag("LeftButton")
    frame:SetScript("OnDragStart", frame.StartMoving)
    frame:SetScript("OnDragStop", frame.StopMovingOrSizing)
    if frame.SetBackdrop then
      pcall(frame.SetBackdrop, frame, { bgFile = "Interface\\DialogFrame\\UI-DialogBox-Background",
        edgeFile = "Interface\\DialogFrame\\UI-DialogBox-Border", edgeSize = 16, insets = { left = 4, right = 4, top = 4, bottom = 4 } })
    end
    local title = frame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
    title:SetPoint("TOP", 0, -10)
    title:SetText("Tribal Market recipes: press Ctrl+C, then paste on the Crafts page")
    local box = CreateFrame("EditBox", nil, frame)
    box:SetMultiLine(true)
    box:SetAutoFocus(false)
    if box.SetMaxLetters then box:SetMaxLetters(0) end
    box:SetFontObject(ChatFontNormal or GameFontHighlight)
    box:SetSize(480, 80)
    box:SetPoint("TOPLEFT", 20, -40)
    box:SetScript("OnEscapePressed", function() frame:Hide() end)
    frame.box = box
    local close = CreateFrame("Button", nil, frame, "UIPanelButtonTemplate")
    close:SetSize(80, 22)
    close:SetPoint("BOTTOM", 0, 12)
    close:SetText("Close")
    close:SetScript("OnClick", function() frame:Hide() end)
    if type(UISpecialFrames) == "table" then table.insert(UISpecialFrames, "TribalMarketRecipes") end
    recipeWindow = frame
  end
  recipeWindow.box:SetText(code)
  recipeWindow:Show()
  recipeWindow.box:SetFocus()
  recipeWindow.box:HighlightText()
end

local function showRecipes()
  scanProtected()
  local professions, ids, count = knownForCharacter()
  if not professions then
    print("Tribal Market: open a profession window first, then type /tm recipes again.")
    return
  end
  local code = TribalMarket_Format.RecipeCode(professions)
  if not code then
    print("Tribal Market: open a profession window first, then type /tm recipes again.")
    return
  end
  local shown, err = pcall(showRecipeWindow, code)
  if not shown then
    debug.lastError = tostring(err)
    print("Tribal Market: could not open the window, copy this code from chat:")
    print(code)
  end
  print("Tribal Market: " .. ids .. " recipes in " .. count .. " professions.")
end

SLASH_TRIBALMARKET1 = "/tribalmarket"
SLASH_TRIBALMARKET2 = "/tm"
SlashCmdList["TRIBALMARKET"] = function(arg)
  local command = type(arg) == "string" and string.lower((string.gsub(arg, "%s+", ""))) or ""
  if command == "debug" then
    local _, ids = knownForCharacter()
    print("Tribal Market debug: hook=" .. debug.hook .. ", calls=" .. debug.calls .. ", shown=" .. debug.shown
      .. ", last item=" .. tostring(debug.lastItem or "none") .. ", last error=" .. tostring(debug.lastError or "none")
      .. ", recipes=" .. ids .. ", api=" .. apiKind())
    return
  end
  if command == "recipes" then
    local ok, err = pcall(showRecipes)
    if not ok then debug.lastError = tostring(err) end
    return
  end
  local ok, message = pcall(function()
    return TribalMarket_Format.Status(TribalMarket_Data, now(), playerFaction())
  end)
  print(ok and message or NO_DATA)
end
