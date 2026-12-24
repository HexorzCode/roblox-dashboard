--[[
	FPS Booster + AntiAFK + Local Web Dashboard Reporter (Headless / No GUI)
	Tracked Attributes: TimePoints (P Coin), Chocolate, Cash, Power + Backpack (Pets, Eggs, Fruits, Equipment)
	Dashboard URL: http://127.0.0.1:3456
]]
local decalsyeeted = true -- true = sembunyikan decal/texture

-- Mode hemat CPU
local FPS_CAP = 15
local AUTO_NEW = true
local HEADLESS = true -- tekan RightShift untuk toggle 3D + GUI

-- Pengaturan Dashboard Lokal / Cloud
local DASHBOARD_URL = "http://127.0.0.1:3456/api/report"
local LICENSE_KEY = "" -- opsional: isi VIP Key kamu (jika kosong, otomatis cek HexaHubV2/key.txt)
local REPORT_INTERVAL = 15 -- kirim heartbeat + data tiap 15 detik
local TRACKED_ATTRS = { "TimePoints", "PCoin", "P Coin", "Chocolate", "Cash", "Money", "Power" }

local g = game
local w = g:GetService("Workspace")
local l = g:GetService("Lighting")
local t = w.Terrain
local Players = g:GetService("Players")
local StarterGui = g:GetService("StarterGui")
local RunService = g:GetService("RunService")
local UserInputService = g:GetService("UserInputService")
local HttpService = g:GetService("HttpService")
local player = Players.LocalPlayer
local playerGui = player:WaitForChild("PlayerGui")

-- Terrain & lighting
t.WaterWaveSize = 0
t.WaterWaveSpeed = 0
t.WaterReflectance = 0
t.WaterTransparency = 0
l.GlobalShadows = false
l.FogEnd = 9e9
l.Brightness = 0

pcall(function() settings().Rendering.QualityLevel = Enum.QualityLevel.Level01 end)
pcall(function() sethiddenproperty(t, "Decoration", false) end)

local function optimize(v)
	if v:IsA("ParticleEmitter") then
		v.Enabled = false
		v.Rate = 0
		v.Lifetime = NumberRange.new(0)
		v:Clear()
	elseif v:IsA("Trail") or v:IsA("Beam") or v:IsA("Fire")
		or v:IsA("Smoke") or v:IsA("Sparkles") or v:IsA("Light") then
		v.Enabled = false
	elseif v:IsA("BillboardGui") or v:IsA("SurfaceGui") or v:IsA("AdGui") then
		v.Enabled = false
	elseif v:IsA("Explosion") then
		v.Visible = false
	elseif v:IsA("BasePart") and not v:IsA("Terrain") then
		v.Material = Enum.Material.SmoothPlastic
		v.Reflectance = 0
		v.CastShadow = false
		if v:IsA("MeshPart") then
			v.TextureID = ""
			v.RenderFidelity = Enum.RenderFidelity.Performance
		end
	elseif (v:IsA("Decal") or v:IsA("Texture")) and decalsyeeted then
		v.Transparency = 1
	elseif v:IsA("SpecialMesh") then
		v.TextureId = ""
	elseif v:IsA("SurfaceAppearance") or v:IsA("Shirt") or v:IsA("Pants")
		or v:IsA("ShirtGraphic") or v:IsA("CharacterMesh") or v:IsA("Sky") then
		v:Destroy()
	elseif v:IsA("PostEffect") then
		v.Enabled = false
	elseif v:IsA("Atmosphere") then
		v.Density = 0
	elseif v:IsA("Clouds") then
		v.Enabled = false
	end
end

local function safeOptimize(v)
	pcall(optimize, v)
end

-- Mode Headless: matikan render 3D + sembunyikan semua GUI
local headless = HEADLESS
local hiddenGuis = setmetatable({}, { __mode = "k" })
local hookedGuis = setmetatable({}, { __mode = "k" })
local sendReportNow -- di-assign di blok reporter

local function hideGui(v)
	if headless and v:IsA("ScreenGui") and v.Enabled then
		hiddenGuis[v] = true
		v.Enabled = false
	end
end

local function watchGui(v)
	if not v:IsA("ScreenGui") then return end
	if not hookedGuis[v] then
		hookedGuis[v] = true
		v:GetPropertyChangedSignal("Enabled"):Connect(function()
			hideGui(v)
		end)
	end
	hideGui(v)
end

local function setHeadless(state)
	headless = state
	pcall(function() RunService:Set3dRenderingEnabled(not state) end)
	pcall(function() StarterGui:SetCoreGuiEnabled(Enum.CoreGuiType.All, not state) end)
	pcall(function() StarterGui:SetCore("TopbarEnabled", not state) end)

	if state then
		for _, v in ipairs(playerGui:GetDescendants()) do
			watchGui(v)
		end
	else
		for gui in pairs(hiddenGuis) do
			if gui and gui.Parent then
				pcall(function() gui.Enabled = true end)
			end
		end
		table.clear(hiddenGuis)
	end

	if sendReportNow then
		task.defer(sendReportNow)
	end
end

playerGui.DescendantAdded:Connect(watchGui)
setHeadless(HEADLESS)

UserInputService.InputBegan:Connect(function(input, processed)
	if not processed and input.KeyCode == Enum.KeyCode.RightShift then
		setHeadless(not headless)
	end
end)

-- Optimasi objek
for i, v in ipairs(g:GetDescendants()) do
	safeOptimize(v)
	if i % 2000 == 0 then task.wait() end
end

if AUTO_NEW then
	w.DescendantAdded:Connect(safeOptimize)
	l.DescendantAdded:Connect(safeOptimize)
	if w.CurrentCamera then
		w.CurrentCamera.DescendantAdded:Connect(safeOptimize)
	end
end

pcall(function() setfpscap(FPS_CAP) end)

-- Anti AFK
local VirtualUser = g:GetService("VirtualUser")
player.Idled:Connect(function()
	VirtualUser:CaptureController()
	VirtualUser:ClickButton2(Vector2.new())
end)

-- Jalan random di sekitar posisi awal
do
	local RADIUS = 10
	local MIN_DELAY, MAX_DELAY = 20, 60
	local rng = Random.new()
	local origin, lastChar

	local function step()
		pcall(function()
			local char = player.Character
			local hum = char and char:FindFirstChildOfClass("Humanoid")
			local root = char and char:FindFirstChild("HumanoidRootPart")
			if not (hum and root) or hum.Health <= 0 then return end

			if char ~= lastChar then
				lastChar, origin = char, root.Position
			end

			local angle = rng:NextNumber(0, math.pi * 2)
			local dist = rng:NextNumber(3, RADIUS)
			local target = origin + Vector3.new(math.cos(angle) * dist, 0, math.sin(angle) * dist)

			local params = RaycastParams.new()
			params.FilterType = Enum.RaycastFilterType.Exclude
			params.FilterDescendantsInstances = { char }
			if workspace:Raycast(target + Vector3.new(0, 3, 0), Vector3.new(0, -12, 0), params) then
				hum:MoveTo(target)
				if rng:NextNumber() < 0.15 then hum.Jump = true end
			end
		end)
		task.delay(rng:NextNumber(MIN_DELAY, MAX_DELAY), step)
	end

	step()
end

-- Local Web Dashboard Reporter
do
	local httpRequest = (syn and syn.request)
		or (http and http.request)
		or http_request
		or (fluxus and fluxus.request)
		or request

	local startTime = os.clock()
	local sessionStart = {}

	local function resolveLicenseKey()
		if type(LICENSE_KEY) == "string" and LICENSE_KEY ~= "" then
			return LICENSE_KEY
		end
		local ok, res = pcall(function()
			if type(isfile) == "function" and type(readfile) == "function" and isfile("HexaHubV2/key.txt") then
				return tostring(readfile("HexaHubV2/key.txt")):gsub("%s+", "")
			end
			return ""
		end)
		if ok and type(res) == "string" and res ~= "" then
			return res
		end
		return nil
	end

	local function collectStats()
		local stats = {}
		local leaderstats = player:FindFirstChild("leaderstats")
		local wallet = player:FindFirstChild("Wallet")

		local function readNumberAttr(name)
			local val = player:GetAttribute(name)
			if val ~= nil then
				local num = tonumber(val)
				if num then return num end
			end
			return nil
		end

		local timePoints = readNumberAttr("TimePoints") or readNumberAttr("PCoin") or readNumberAttr("P Coin")
		if timePoints ~= nil then
			stats["TimePoints"] = math.floor(timePoints)
		end

		local chocolate = readNumberAttr("Chocolate")
		if chocolate ~= nil then
			stats["Chocolate"] = math.floor(chocolate)
		end

		local cashVal = nil
		if wallet then
			local cashObj = wallet:FindFirstChild("Cash")
			if cashObj and (cashObj:IsA("NumberValue") or cashObj:IsA("IntValue")) then
				cashVal = tonumber(cashObj.Value)
			end
		end
		if cashVal == nil then
			cashVal = readNumberAttr("Cash") or readNumberAttr("CashEarned")
		end
		if cashVal ~= nil then
			stats["Cash"] = math.floor(cashVal)
		end

		local forceVal = readNumberAttr("Force") or readNumberAttr("Power")
		if forceVal == nil and leaderstats then
			local fObj = leaderstats:FindFirstChild("Force") or leaderstats:FindFirstChild("Power")
			if fObj and (fObj:IsA("NumberValue") or fObj:IsA("IntValue")) then
				forceVal = tonumber(fObj.Value)
			end
		end
		if forceVal ~= nil then
			stats["Power"] = math.floor(forceVal)
		end

		for k, val in pairs(stats) do
			local num = tonumber(val)
			if num and sessionStart[k] == nil then
				sessionStart[k] = num
			end
		end
		return stats
	end

	local function decodeJsonAttr(attrName)
		local raw = player:GetAttribute(attrName)
		if type(raw) ~= "string" or raw == "" then return nil end
		local ok, parsed = pcall(HttpService.JSONDecode, HttpService, raw)
		if ok and type(parsed) == "table" then
			return parsed
		end
		return nil
	end

	local function collectFruitAndBackpack()
		local seen = {}
		local byMutation = {}
		local bucketMap = {}
		local total = 0
		local mutatedTotal = 0
		local giantTotal = 0

		local petsMap = {}
		local eggsMap = {}
		local fruitsMap = {}
		local equipMap = {}

		local function addPet(name, rarity, mutation, level, qty)
			local pKey = name .. "|" .. rarity .. "|" .. mutation .. "|" .. tostring(level)
			local pItem = petsMap[pKey]
			if not pItem then
				pItem = { name = name, rarity = rarity, mutation = mutation, level = level, count = 0 }
				petsMap[pKey] = pItem
			end
			pItem.count += qty
		end

		local function addEgg(name, rarity, qty)
			local eKey = name .. "|" .. rarity
			local eItem = eggsMap[eKey]
			if not eItem then
				eItem = { name = name, rarity = rarity, count = 0 }
				eggsMap[eKey] = eItem
			end
			eItem.count += qty
		end

		local function addEquipment(name, slot, tier, bonus, qty)
			local qKey = name .. "|" .. slot .. "|" .. tier
			local qItem = equipMap[qKey]
			if not qItem then
				qItem = { name = name, slot = slot, tier = tier, bonus = bonus, count = 0 }
				equipMap[qKey] = qItem
			end
			qItem.count += qty
		end

		-- 1) PenPets JSON attribute
		local penPets = decodeJsonAttr("PenPets")
		if penPets then
			for _, pet in ipairs(penPets) do
				if type(pet) == "table" then
					local name = tostring(pet.Species or pet.Name or pet.Pet or "Pet")
					local rarity = tostring(pet.Tier or pet.Rarity or "Common")
					local mutation = tostring(pet.Mutation or "Normal")
					local level = tonumber(pet.Level) or 1
					addPet(name, rarity, mutation, level, 1)
				end
			end
		end

		-- 2) PenEggs JSON attribute
		local penEggs = decodeJsonAttr("PenEggs")
		if penEggs then
			for _, egg in ipairs(penEggs) do
				if type(egg) == "table" then
					local name = tostring(egg.Egg or egg.Species or egg.Name or "Egg")
					local rarity = tostring(egg.Mutation or egg.Tier or egg.Rarity or "Basic")
					local cnt = tonumber(egg.Count) or 1
					addEgg(name, rarity, cnt)
				end
			end
		end

		-- 3) MountsOwned & Trails attributes as Equipment
		local mountsRaw = player:GetAttribute("MountsOwned")
		if type(mountsRaw) == "string" and mountsRaw ~= "" then
			local mountBonus = tonumber(player:GetAttribute("MountBonus")) or 1
			local equippedMount = tostring(player:GetAttribute("EquippedMount") or "")
			for mountName in string.gmatch(mountsRaw, "[^,]+") do
				local cleanMount = mountName:match("^%s*(.-)%s*$")
				if cleanMount ~= "" then
					local tier = (cleanMount == equippedMount) and "Equipped" or "Owned"
					local bonus = (mountBonus > 1) and ("+" .. tostring(math.floor((mountBonus - 1) * 100 + 0.5)) .. "% Speed") or "Mount"
					addEquipment(cleanMount .. " Mount", "Mount", tier, bonus, 1)
				end
			end
		end

		local trailsRaw = decodeJsonAttr("Trails")
		if trailsRaw then
			local equippedTrail = tostring(player:GetAttribute("Trail") or "")
			for _, tr in ipairs(trailsRaw) do
				local trName = tostring(tr or "")
				if trName ~= "" then
					local tier = (trName == equippedTrail) and "Equipped" or "Owned"
					addEquipment(trName .. " Trail", "Trail", tier, "Cosmetic", 1)
				end
			end
		end

		-- 4) Scan Backpack, Character, and optional folders
		local function scanContainer(container)
			if not container then return end
			for _, child in ipairs(container:GetChildren()) do
				if not seen[child] then
					local fruitName = child:GetAttribute("Fruit")
					local petName = child:GetAttribute("Pet") or child:GetAttribute("Species")
					local eggName = child:GetAttribute("Egg") or child:GetAttribute("EggName")
					local equipName = child:GetAttribute("Equipment") or child:GetAttribute("Gear")
					local catAttr = string.lower(tostring(child:GetAttribute("Category") or child:GetAttribute("Type") or ""))
					local lowerName = string.lower(child.Name)

					if child:IsA("Tool") and type(fruitName) == "string" and fruitName ~= "" then
						seen[child] = true
						local mutRaw = child:GetAttribute("Mutation")
						local mutation = (type(mutRaw) == "string" and mutRaw ~= "") and mutRaw or "Normal"
						local giantPct = tonumber(child:GetAttribute("Giant")) or 0
						local isGiant = giantPct >= 100
						local isNormal = string.lower(mutation) == "normal"

						total += 1
						if not isNormal then
							mutatedTotal += 1
						end
						if isGiant then
							giantTotal += 1
						end

						byMutation[mutation] = (byMutation[mutation] or 0) + 1
						local entry = bucketMap[mutation]
						if not entry then
							entry = {
								mutation = mutation,
								count = 0,
								giantCount = 0,
								fruits = {},
							}
							bucketMap[mutation] = entry
						end
						entry.count += 1
						if isGiant then
							entry.giantCount += 1
						end
						entry.fruits[fruitName] = (entry.fruits[fruitName] or 0) + 1

						local fKey = fruitName .. "|" .. mutation .. "|" .. tostring(math.floor(giantPct))
						local fItem = fruitsMap[fKey]
						if not fItem then
							fItem = {
								name = fruitName,
								mutation = mutation,
								sizePercent = math.floor(giantPct),
								count = 0,
							}
							fruitsMap[fKey] = fItem
						end
						fItem.count += 1
					elseif (type(petName) == "string" and petName ~= "") or catAttr == "pet" or catAttr == "pets" then
						seen[child] = true
						local name = (type(petName) == "string" and petName ~= "") and petName or child.Name
						local rarity = tostring(child:GetAttribute("Tier") or child:GetAttribute("Rarity") or "Common")
						local mutation = tostring(child:GetAttribute("Mutation") or "Normal")
						local level = tonumber(child:GetAttribute("Level")) or 1
						addPet(name, rarity, mutation, level, 1)
					elseif (type(eggName) == "string" and eggName ~= "") or catAttr == "egg" or catAttr == "eggs" or (child:IsA("Tool") and string.find(lowerName, "egg", 1, true) ~= nil) then
						seen[child] = true
						local name = (type(eggName) == "string" and eggName ~= "") and eggName or child.Name
						local rarity = tostring(child:GetAttribute("Mutation") or child:GetAttribute("Rarity") or child:GetAttribute("Tier") or "Basic")
						addEgg(name, rarity, 1)
					elseif child:IsA("Tool") or (type(equipName) == "string" and equipName ~= "") or catAttr == "equipment" or catAttr == "gear" then
						seen[child] = true
						local name = (type(equipName) == "string" and equipName ~= "") and equipName or child.Name
						local slot = tostring(child:GetAttribute("Slot") or child:GetAttribute("Type") or "")
						local tier = tostring(child:GetAttribute("Tier") or child:GetAttribute("Rarity") or "")
						local bonus = tostring(child:GetAttribute("Bonus") or "")

						if name == "Axe" then
							local axeLv = tonumber(player:GetAttribute("AxeLevel")) or 0
							local axeBonus = tonumber(player:GetAttribute("AxeBonus")) or 1
							slot = slot ~= "" and slot or "Weapon"
							tier = tier ~= "" and tier or ("Lv." .. tostring(axeLv))
							bonus = bonus ~= "" and bonus or (tostring(axeBonus) .. "x Power")
						elseif name == "Bat" then
							slot = slot ~= "" and slot or "Weapon"
							tier = tier ~= "" and tier or "Hotbar"
							bonus = bonus ~= "" and bonus or "Knockback"
						elseif name == "Trap" then
							slot = slot ~= "" and slot or "Trap"
							tier = tier ~= "" and tier or "Utility"
							bonus = bonus ~= "" and bonus or "Base Defense"
						else
							slot = slot ~= "" and slot or "Gear"
							tier = tier ~= "" and tier or "Owned"
							bonus = bonus ~= "" and bonus or "Tool"
						end

						addEquipment(name, slot, tier, bonus, 1)
					end
				end
			end
		end

		scanContainer(player:FindFirstChildOfClass("Backpack"))
		scanContainer(player.Character)
		scanContainer(player:FindFirstChild("Pets"))
		scanContainer(player:FindFirstChild("Eggs"))
		scanContainer(player:FindFirstChild("Equipment"))

		local function mapToList(tbl)
			local list = {}
			for _, v in pairs(tbl) do
				table.insert(list, v)
			end
			return list
		end

		local entries = {}
		for _, entry in pairs(bucketMap) do
			table.insert(entries, entry)
		end

		return {
			total = total,
			mutatedTotal = mutatedTotal,
			giantTotal = giantTotal,
			byMutation = byMutation,
			entries = entries,
		}, {
			pets = mapToList(petsMap),
			eggs = mapToList(eggsMap),
			fruits = mapToList(fruitsMap),
			equipment = mapToList(equipMap),
		}
	end

	sendReportNow = function()
		pcall(function()
			if not httpRequest then return end
			local fruitInv, backpack = collectFruitAndBackpack()
			local payload = {
				userId = player.UserId,
				username = player.Name,
				displayName = player.DisplayName,
				placeId = game.PlaceId,
				jobId = game.JobId,
				uptimeSec = math.floor(os.clock() - startTime),
				headless = headless,
				fpsCap = FPS_CAP,
				licenseKey = resolveLicenseKey(),
				stats = collectStats(),
				sessionStart = sessionStart,
				fruitInventory = fruitInv,
				backpack = backpack,
			}

			httpRequest({
				Url = DASHBOARD_URL,
				Method = "POST",
				Headers = { ["Content-Type"] = "application/json" },
				Body = HttpService:JSONEncode(payload),
			})
		end)
	end

	local function loopReport()
		sendReportNow()
		task.delay(REPORT_INTERVAL, loopReport)
	end

	loopReport()
end
