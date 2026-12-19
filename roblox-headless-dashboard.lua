--[[
	FPS Booster + AntiAFK + Local Web Dashboard Reporter (Headless / No GUI)
	Tracked Attributes: TimePoints, Chocolate
	Dashboard URL: http://127.0.0.1:3456
]]
local decalsyeeted = true -- true = sembunyikan decal/texture

-- Mode hemat CPU
local FPS_CAP = 15
local AUTO_NEW = true
local HEADLESS = true -- tekan RightShift untuk toggle 3D + GUI

-- Pengaturan Dashboard Lokal
local DASHBOARD_URL = "http://127.0.0.1:3456/api/report"
local REPORT_INTERVAL = 15 -- kirim heartbeat + data tiap 15 detik
local TRACKED_ATTRS = { "TimePoints", "Chocolate" }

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

	local function collectStats()
		local stats = {}
		for _, attrName in ipairs(TRACKED_ATTRS) do
			local val = player:GetAttribute(attrName)
			if val ~= nil then
				stats[attrName] = val
				local num = tonumber(val)
				if num and sessionStart[attrName] == nil then
					sessionStart[attrName] = num
				end
			end
		end
		return stats
	end

	local function collectFruitInventory()
		local seen = {}
		local byMutation = {}
		local bucketMap = {}
		local total = 0
		local mutatedTotal = 0
		local giantTotal = 0

		local function scanContainer(container)
			if not container then return end
			for _, child in ipairs(container:GetChildren()) do
				if child:IsA("Tool") and not seen[child] then
					local fruitName = child:GetAttribute("Fruit")
					if type(fruitName) == "string" and fruitName ~= "" then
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
					end
				end
			end
		end

		scanContainer(player:FindFirstChildOfClass("Backpack"))
		scanContainer(player.Character)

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
		}
	end

	sendReportNow = function()
		pcall(function()
			if not httpRequest then return end
			local payload = {
				userId = player.UserId,
				username = player.Name,
				displayName = player.DisplayName,
				placeId = game.PlaceId,
				jobId = game.JobId,
				uptimeSec = math.floor(os.clock() - startTime),
				headless = headless,
				fpsCap = FPS_CAP,
				stats = collectStats(),
				sessionStart = sessionStart,
				fruitInventory = collectFruitInventory(),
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
