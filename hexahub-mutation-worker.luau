--!strict
--[[
	HexaHub — Mutation Hunter Worker (HexaHubMutationWorker.luau)
	Aligned to Section A Single-Source-of-Truth JSON schema:
	{
	  "id": "string",
	  "placeId": 86473586185495,
	  "jobId": "string",
	  "zone": 3,
	  "zoneName": "string",
	  "mutation": "string",
	  "fruitName": "string",
	  "sizePercent": 100,
	  "position": { "x": 0, "y": 0, "z": 0 },
	  "workerUsername": "string",
	  "detectedAt": 1734967560,
	  "expiresAt": 1734967860,
	  "status": "active"
	}

	Publishes findings to:
	  1. Dashboard API: POST https://hexablox-dashboard.vercel.app/api/mutations
	  2. Local Mirror : HexaHubV2/worker_signal.json
	  3. Optional Discord Webhook
]]

if not game:IsLoaded() then
	game.Loaded:Wait()
end

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local CollectionService = game:GetService("CollectionService")
local TeleportService = game:GetService("TeleportService")
local HttpService = game:GetService("HttpService")
local UserInputService = game:GetService("UserInputService")
local CoreGui = game:GetService("CoreGui")

local function getLocalPlayer(): Player
	local lp = Players.LocalPlayer
	while not lp do
		Players:GetPropertyChangedSignal("LocalPlayer"):Wait()
		lp = Players.LocalPlayer
	end
	return lp
end

local player = getLocalPlayer()
local w = workspace

if type(_G.__HexaMutationWorkerCleanup) == "function" then
	pcall(_G.__HexaMutationWorkerCleanup, true)
end

local workerToken = {}
_G.__HexaMutationWorkerToken = workerToken

local function isRunning(): boolean
	return _G.__HexaMutationWorkerToken == workerToken
end

-- Executor compatibility helpers
local gEnv: any = if type(getgenv) == "function" then getgenv() else nil
local function getExecFn(name: string): any
	if type(gEnv) == "table" and type(gEnv[name]) == "function" then
		return gEnv[name]
	end
	local env = getfenv(0) :: any
	if type(env) == "table" and type(env[name]) == "function" then
		return env[name]
	end
	return nil
end

local fnRequest = getExecFn("request")
	or getExecFn("http_request")
	or (if type(http) == "table" then (http :: any).request else nil)
	or (if type(gEnv) == "table" and type(gEnv.syn) == "table" then gEnv.syn.request else nil)
local fnReadFile = getExecFn("readfile")
local fnWriteFile = getExecFn("writefile")
local fnIsFile = getExecFn("isfile")
local fnIsFolder = getExecFn("isfolder")
local fnMakeFolder = getExecFn("makefolder")
local fnQueueTeleport = getExecFn("queue_on_teleport")
	or getExecFn("queueonteleport")
	or (if type(gEnv) == "table" and type(gEnv.syn) == "table" then gEnv.syn.queue_on_teleport else nil)
local fnClearQueueTeleport = getExecFn("clearqueueonteleport")
local fnSetClipboard = getExecFn("setclipboard") or getExecFn("toclipboard")
local fnGetHui = getExecFn("gethui")
local fnGetHwid = getExecFn("gethwid")

local DATA_DIR = "HexaHubV2"
local DEFAULT_DASHBOARD_URL = "https://hexablox-dashboard.vercel.app/api/mutations"
local DEFAULT_WORKER_SCRIPT_URL = "https://hexablox-dashboard.vercel.app/api/mutations/worker"
local CONFIG_PATH = DATA_DIR .. "/mutation_worker_config.json"
local VISITED_PATH = DATA_DIR .. "/worker_visited.json"
local SERVERS_PATH = DATA_DIR .. "/worker_servers.json"
local WORKERS_PATH = DATA_DIR .. "/worker_active.json"
local LOCAL_SIGNAL_PATH = DATA_DIR .. "/worker_signal.json"
local KEY_FILE = DATA_DIR .. "/key.txt"
local SCRIPT_CACHE_PATH = DATA_DIR .. "/HexaHubMutationWorker_cached.luau"

local VISITED_TTL_SEC = 20 * 60
local VISITED_MAX = 200
local SERVER_CACHE_TTL_SEC = 180
local WORKER_TTL_SEC = 45
local LOCAL_MIRROR_CAP = 50
local DEFAULT_SIGNAL_TTL_SEC = 0

math.randomseed(math.floor(os.clock() * 1000) + player.UserId)

local function ensureDir()
	if type(fnIsFolder) == "function" and type(fnMakeFolder) == "function" then
		local ok, exists = pcall(fnIsFolder, DATA_DIR)
		if ok and not exists then
			pcall(fnMakeFolder, DATA_DIR)
		end
	end
end

local function readJsonFile(path: string): any
	if type(fnIsFile) ~= "function" or type(fnReadFile) ~= "function" then
		return nil
	end
	local okEx, exists = pcall(fnIsFile, path)
	if not okEx or not exists then
		return nil
	end
	local okR, raw = pcall(fnReadFile, path)
	if not okR or type(raw) ~= "string" or raw == "" then
		return nil
	end
	local okDec, parsed = pcall(HttpService.JSONDecode, HttpService, raw)
	if okDec then
		return parsed
	end
	return nil
end

local function writeJsonFile(path: string, data: any): boolean
	if type(fnWriteFile) ~= "function" then
		return false
	end
	ensureDir()
	local okEnc, encoded = pcall(HttpService.JSONEncode, HttpService, data)
	if okEnc and type(encoded) == "string" then
		local okW = pcall(fnWriteFile, path, encoded)
		return okW
	end
	return false
end

local function trimStr(s: any): string
	if type(s) ~= "string" then
		return ""
	end
	return (string.match(s, "^%s*(.-)%s*$") or "")
end

local function round2(n: number): number
	return math.floor(n * 100 + 0.5) / 100
end

local function slugPart(s: string): string
	local low = string.lower(s)
	local cleaned = string.gsub(low, "[^a-z0-9]+", "-")
	cleaned = string.gsub(cleaned, "^%-+", "")
	cleaned = string.gsub(cleaned, "%-+$", "")
	if #cleaned > 24 then
		cleaned = string.sub(cleaned, 1, 24)
	end
	return if cleaned ~= "" then cleaned else "x"
end

local function resolveAuthCredentials(): (string, string, string)
	local keyStr = ""
	if type(_G.__HexaHubKeySession) == "table" and type(_G.__HexaHubKeySession.key) == "string" then
		keyStr = string.upper((string.gsub(_G.__HexaHubKeySession.key, "%s+", "")))
	elseif type(gEnv) == "table" and type(gEnv.__HexaHubKeySession) == "table" and type(gEnv.__HexaHubKeySession.key) == "string" then
		keyStr = string.upper((string.gsub(gEnv.__HexaHubKeySession.key, "%s+", "")))
	elseif type(fnIsFile) == "function" and type(fnReadFile) == "function" then
		local okEx, ex = pcall(fnIsFile, KEY_FILE)
		if okEx and ex then
			local okR, raw = pcall(fnReadFile, KEY_FILE)
			if okR and type(raw) == "string" then
				keyStr = string.upper((string.gsub(raw, "%s+", "")))
			end
		end
	end

	local hwid = ""
	if type(fnGetHwid) == "function" then
		local okH, hv = pcall(fnGetHwid)
		if okH and hv ~= nil then
			hwid = trimStr(tostring(hv))
		end
	end
	local clientId = ""
	pcall(function()
		clientId = trimStr(tostring(game:GetService("RbxAnalyticsService"):GetClientId()))
	end)
	if hwid == "" then
		hwid = clientId
	end
	return keyStr, hwid, clientId
end

-- Game modules
local eggGameFolder = ReplicatedStorage:WaitForChild("EggGame", 10)
local configInst = eggGameFolder and eggGameFolder:FindFirstChild("Config")
local treesInst = eggGameFolder and eggGameFolder:FindFirstChild("Trees")
local configModule: any = nil
local treesModule: any = nil
if configInst and configInst:IsA("ModuleScript") then
	local ok, mod = pcall(require, configInst)
	if ok and type(mod) == "table" then
		configModule = mod
	end
end
if treesInst and treesInst:IsA("ModuleScript") then
	local ok, mod = pcall(require, treesInst)
	if ok and type(mod) == "table" then
		treesModule = mod
	end
end

-- Build mutation rank table (rarest = highest)
local mutationRank: { [string]: number } = {
	Glitched = 18,
	Divine = 17,
	Astral = 16,
	Nebula = 15,
	Void = 14,
	["Dark Matter"] = 13,
	Frozen = 12,
	Volcanic = 11,
	Rainbow = 10,
	Diamond = 9,
	["Candy Cane"] = 8,
	Toxic = 7,
	Gold = 6,
	Chocolate = 5,
	Electric = 4,
	Bloom = 3,
	Wet = 2,
	Shiny = 1,
}
local mutationOptions: { string } = {}

if configModule and type(configModule.Mutations) == "table" then
	local entries: { { name: string, chance: number, price: number } } = {}
	for _, m in ipairs(configModule.Mutations) do
		if type(m) == "table" and type(m.Name) == "string" and m.Name ~= "" and m.Name ~= "Normal" then
			local tc = tonumber(m.TreeChance) or 0
			local c = tonumber(m.Chance) or 0
			local effChance = if tc > 0 then tc elseif c > 0 then c else 1
			table.insert(entries, {
				name = m.Name,
				chance = effChance,
				price = tonumber(m.PriceMultiplier) or 1,
			})
		end
	end
	if #entries > 0 then
		table.sort(entries, function(a, b)
			if a.chance ~= b.chance then return a.chance < b.chance end
			if a.price ~= b.price then return a.price > b.price end
			return a.name < b.name
		end)
		table.clear(mutationRank)
		local total = #entries
		for i, e in ipairs(entries) do
			mutationRank[e.name] = total - i + 1
			table.insert(mutationOptions, e.name)
		end
	end
end
if #mutationOptions == 0 then
	local tmp: { { name: string, rank: number } } = {}
	for name, r in pairs(mutationRank) do
		table.insert(tmp, { name = name, rank = r })
	end
	table.sort(tmp, function(a, b) return a.rank > b.rank end)
	for _, entry in ipairs(tmp) do
		table.insert(mutationOptions, entry.name)
	end
end

local fruitToZone: { [string]: number } = {}
local zoneNames: { [number]: string } = {}
local fruitOptions: { string } = {}
local seenFruitOpt: { [string]: boolean } = {}
if treesModule and type(treesModule.Zones) == "table" then
	for zIdx, entry in ipairs(treesModule.Zones) do
		if type(zIdx) == "number" and type(entry) == "table" then
			if type(entry.Fruit) == "string" and entry.Fruit ~= "" then
				fruitToZone[entry.Fruit] = zIdx
				if not seenFruitOpt[entry.Fruit] then
					seenFruitOpt[entry.Fruit] = true
					table.insert(fruitOptions, entry.Fruit)
				end
			end
			if type(entry.Name) == "string" and entry.Name ~= "" then
				zoneNames[zIdx] = entry.Name
			end
		end
	end
end
if configModule and type(configModule.Fruits) == "table" then
	for _, f in ipairs(configModule.Fruits) do
		if type(f) == "table" and type(f.Name) == "string" and f.Name ~= "" and not seenFruitOpt[f.Name] then
			seenFruitOpt[f.Name] = true
			table.insert(fruitOptions, f.Name)
		end
	end
end
if #fruitOptions == 0 then
	fruitOptions = { "Quantum Berry", "Zero-G Melon", "Plasma Lemon", "Iron Pinecone", "Neon Avocado", "Brass Acorn", "Star Coconut", "Golden Pepper", "Golden Apple", "Starfruit", "Dragonfruit", "Watermelon", "Strawberry", "Banana", "Apple" }
end
table.sort(fruitOptions, function(a, b)
	local za = fruitToZone[a] or 0
	local zb = fruitToZone[b] or 0
	if za ~= zb then return za > zb end
	return a < b
end)

local function getZoneName(z: number): string
	if z > 0 and type(zoneNames[z]) == "string" and zoneNames[z] ~= "" then
		return zoneNames[z]
	end
	return if z > 0 then ("Zone " .. tostring(z)) else "Unknown"
end

-- State & persistent config
local GIANT_PRESETS = { 0, 100, 150, 200, 300, 500, 800 }
local MATCH_MODES = { "Mut OR Giant", "Mut Only", "Giant Only", "Mut AND Giant" }

local state = {
	running = false,
	scanning = false,
	hopping = false,
	autoHop = true,
	allZones = true,
	includeGroundFruits = true,
	pauseHopOnNight = true,
	autoResume = true,
	localMirrorEnabled = true,
	dashboardUrl = DEFAULT_DASHBOARD_URL,
	workerScriptUrl = DEFAULT_WORKER_SCRIPT_URL,
	workerSecret = "",
	webhookEnabled = false,
	webhookUrl = "",
	signalTtlSec = DEFAULT_SIGNAL_TTL_SEC,
	-- Server (Dashboard) filters
	selectedMutations = {} :: { [string]: boolean },
	selectedFruits = {} :: { [string]: boolean },
	minGiantPercent = 0,
	matchModeIdx = 1,
	-- Discord Webhook filters (independent)
	discordSelectedMutations = {} :: { [string]: boolean },
	discordSelectedFruits = {} :: { [string]: boolean },
	discordMinGiantPercent = 0,
	discordMatchModeIdx = 1,
	hopDelaySec = 2.0,
	foundDelaySec = 2.0,
	hopsCount = 0,
	sentCount = 0,
	failedCount = 0,
	httpBackoffUntil = 0,
	httpFailStreak = 0,
	dashBackoffUntil = 0,
	dashFailStreak = 0,
	lastPushStatus = "-",
	statusText = "Ready (Idle)",
	lastResultText = "Press 'Scan & Publish' or 'Start Worker'.",
}

local function loadConfig()
	local saved = readJsonFile(CONFIG_PATH)
	if type(saved) ~= "table" then
		return
	end
	local function loadBoolSet(raw: any): { [string]: boolean }
		local clean: { [string]: boolean } = {}
		if type(raw) == "table" then
			for k, v in pairs(raw) do
				if type(k) == "string" and v == true then
					clean[k] = true
				end
			end
		end
		return clean
	end
	if type(saved.selectedMutations) == "table" then
		state.selectedMutations = loadBoolSet(saved.selectedMutations)
	end
	if type(saved.selectedFruits) == "table" then
		state.selectedFruits = loadBoolSet(saved.selectedFruits)
	end
	if type(saved.minGiantPercent) == "number" then
		state.minGiantPercent = math.clamp(math.floor(saved.minGiantPercent), 0, 1000)
	end
	if type(saved.matchModeIdx) == "number" then
		state.matchModeIdx = math.clamp(math.floor(saved.matchModeIdx), 1, #MATCH_MODES)
	end
	if type(saved.discordSelectedMutations) == "table" then
		state.discordSelectedMutations = loadBoolSet(saved.discordSelectedMutations)
	end
	if type(saved.discordSelectedFruits) == "table" then
		state.discordSelectedFruits = loadBoolSet(saved.discordSelectedFruits)
	end
	if type(saved.discordMinGiantPercent) == "number" then
		state.discordMinGiantPercent = math.clamp(math.floor(saved.discordMinGiantPercent), 0, 1000)
	end
	if type(saved.discordMatchModeIdx) == "number" then
		state.discordMatchModeIdx = math.clamp(math.floor(saved.discordMatchModeIdx), 1, #MATCH_MODES)
	end
	if type(saved.autoHop) == "boolean" then state.autoHop = saved.autoHop end
	if type(saved.allZones) == "boolean" then state.allZones = saved.allZones end
	if type(saved.includeGroundFruits) == "boolean" then state.includeGroundFruits = saved.includeGroundFruits end
	if type(saved.pauseHopOnNight) == "boolean" then state.pauseHopOnNight = saved.pauseHopOnNight end
	if type(saved.autoResume) == "boolean" then state.autoResume = saved.autoResume end
	if type(saved.localMirrorEnabled) == "boolean" then state.localMirrorEnabled = saved.localMirrorEnabled end
	if type(saved.dashboardUrl) == "string" and trimStr(saved.dashboardUrl) ~= "" then state.dashboardUrl = trimStr(saved.dashboardUrl) end
	if type(saved.workerScriptUrl) == "string" and trimStr(saved.workerScriptUrl) ~= "" then state.workerScriptUrl = trimStr(saved.workerScriptUrl) end
	if type(saved.workerSecret) == "string" then state.workerSecret = trimStr(saved.workerSecret) end
	if type(saved.webhookEnabled) == "boolean" then state.webhookEnabled = saved.webhookEnabled end
	if type(saved.webhookUrl) == "string" then state.webhookUrl = trimStr(saved.webhookUrl) end
	if type(saved.signalTtlSec) == "number" then
		local ttlVal = math.floor(saved.signalTtlSec)
		state.signalTtlSec = if ttlVal <= 0 then 0 else math.clamp(ttlVal, 60, 14400)
	end
	if type(saved.hopsCount) == "number" then state.hopsCount = math.max(0, math.floor(saved.hopsCount)) end
	if type(saved.sentCount) == "number" then state.sentCount = math.max(0, math.floor(saved.sentCount)) end
	if type(saved.running) == "boolean" then state.running = saved.running end
end

local function saveConfig()
	writeJsonFile(CONFIG_PATH, {
		running = state.running,
		autoHop = state.autoHop,
		allZones = state.allZones,
		includeGroundFruits = state.includeGroundFruits,
		pauseHopOnNight = state.pauseHopOnNight,
		autoResume = state.autoResume,
		localMirrorEnabled = state.localMirrorEnabled,
		dashboardUrl = state.dashboardUrl,
		workerScriptUrl = state.workerScriptUrl,
		workerSecret = state.workerSecret,
		webhookEnabled = state.webhookEnabled,
		webhookUrl = state.webhookUrl,
		signalTtlSec = state.signalTtlSec,
		selectedMutations = state.selectedMutations,
		selectedFruits = state.selectedFruits,
		minGiantPercent = state.minGiantPercent,
		matchModeIdx = state.matchModeIdx,
		discordSelectedMutations = state.discordSelectedMutations,
		discordSelectedFruits = state.discordSelectedFruits,
		discordMinGiantPercent = state.discordMinGiantPercent,
		discordMatchModeIdx = state.discordMatchModeIdx,
		hopsCount = state.hopsCount,
		sentCount = state.sentCount,
	})
end

loadConfig()
if state.running then
	state.statusText = "Resumed — scanning forest..."
end

-- Visited JobIds blacklist (capped, TTL 20m)
local visitedMap: { [string]: number } = {}
local function pruneVisited()
	local nowUnix = os.time()
	local arr: { { k: string, t: number } } = {}
	for jid, ts in pairs(visitedMap) do
		if (nowUnix - ts) >= VISITED_TTL_SEC then
			visitedMap[jid] = nil
		else
			table.insert(arr, { k = jid, t = ts })
		end
	end
	if #arr > VISITED_MAX then
		table.sort(arr, function(a, b) return a.t < b.t end)
		for i = 1, (#arr - VISITED_MAX) do
			visitedMap[arr[i].k] = nil
		end
	end
end

local function reloadVisitedFromDisk()
	local raw = readJsonFile(VISITED_PATH)
	local nowUnix = os.time()
	if type(raw) == "table" then
		for jid, ts in pairs(raw) do
			if type(jid) == "string" and type(ts) == "number" and (nowUnix - ts) < VISITED_TTL_SEC then
				if not visitedMap[jid] or ts > visitedMap[jid] then
					visitedMap[jid] = ts
				end
			end
		end
	end
	pruneVisited()
end

local function markJobVisited(jobId: string)
	if jobId == "" then
		return
	end
	reloadVisitedFromDisk()
	visitedMap[jobId] = os.time()
	pruneVisited()
	writeJsonFile(VISITED_PATH, visitedMap)
end

local function getVisitedCount(): number
	local n = 0
	for _ in pairs(visitedMap) do n += 1 end
	return n
end

reloadVisitedFromDisk()

-- Multi-worker coordination (lowest UserId stays, higher hops)
local myWorkerKey = tostring(player.UserId)
local function readActiveWorkers(): { [string]: any }
	local raw = readJsonFile(WORKERS_PATH)
	local nowUnix = os.time()
	local clean: { [string]: any } = {}
	if type(raw) == "table" then
		for k, entry in pairs(raw) do
			if type(k) == "string" and type(entry) == "table" and type(entry.updatedAt) == "number" then
				if (nowUnix - entry.updatedAt) < WORKER_TTL_SEC then
					clean[k] = entry
				end
			end
		end
	end
	return clean
end

local function syncWorkerRegistry(reservedJobId: string?)
	local workers = readActiveWorkers()
	workers[myWorkerKey] = {
		name = player.Name,
		userId = player.UserId,
		jobId = reservedJobId or game.JobId,
		updatedAt = os.time(),
		running = state.running,
	}
	writeJsonFile(WORKERS_PATH, workers)
end

local function unregisterWorker()
	local workers = readActiveWorkers()
	if workers[myWorkerKey] ~= nil then
		workers[myWorkerKey] = nil
		writeJsonFile(WORKERS_PATH, workers)
	end
end

local function checkWorkerCollision(): (boolean, string?)
	local workers = readActiveWorkers()
	local inServerIds: { [number]: boolean } = {}
	for _, p in ipairs(Players:GetPlayers()) do
		inServerIds[p.UserId] = true
	end
	for k, entry in pairs(workers) do
		if k ~= myWorkerKey then
			local otherUid = tonumber(entry.userId) or 0
			local sameJob = (type(entry.jobId) == "string" and entry.jobId ~= "" and entry.jobId == game.JobId)
			local physicallyHere = (otherUid > 0 and inServerIds[otherUid] == true)
			if (sameJob or physicallyHere) and otherUid > 0 and otherUid < player.UserId then
				return true, tostring(entry.name or k)
			end
		end
	end
	return false, nil
end

-- Zone & night helpers
local function getAvailableZones(): { number }
	local out: { number } = {}
	if treesModule and type(treesModule.Zones) == "table" then
		for idx, entry in ipairs(treesModule.Zones) do
			if type(idx) == "number" and type(entry) == "table" then
				table.insert(out, idx)
			end
		end
	end
	if #out == 0 then
		for i = 1, 28 do
			table.insert(out, i)
		end
	end
	table.sort(out)
	return out
end

local function getMaxZoneForPlayer(): number
	local zones = getAvailableZones()
	if state.allZones then
		return zones[#zones] or 28
	end
	local myForce = tonumber(player:GetAttribute("Force")) or 0
	local best = zones[1] or 1
	if treesModule and type(treesModule.recommendedForce) == "function" then
		for _, z in ipairs(zones) do
			local ok, req = pcall(treesModule.recommendedForce, z)
			if ok and type(req) == "number" and myForce >= req then
				best = z
			end
		end
	end
	return best
end

local function getZoneCenter(zIdx: number): Vector3?
	local zonesFolder = w:FindFirstChild("Zones")
	local zFolder = zonesFolder and zonesFolder:FindFirstChild("Zone" .. tostring(zIdx))
	if zFolder then
		local p = zFolder:FindFirstChildWhichIsA("BasePart", true)
		if p then return p.Position end
	end
	return nil
end

local function getNightInfo(): (boolean, number, number, string)
	local nowServer = w:GetServerTimeNow()
	if treesInst then
		local closed = treesInst:GetAttribute("CurtainClosed") == true
		local nextClose = tonumber(treesInst:GetAttribute("CurtainNextClose")) or 0
		if closed then
			local openAt = tonumber(treesInst:GetAttribute("CurtainOpenAt")) or 0
			local rem = math.max(0, openAt - nowServer)
			return true, rem, 0, ("Night (opens %ds)"):format(math.ceil(rem))
		end
		if nextClose > 0 then
			local rem = math.max(0, nextClose - nowServer)
			if rem <= 10 then
				return true, rem, nextClose, ("Closing in %ds"):format(math.ceil(rem))
			end
			return false, rem, nextClose, ("Day (%ds left)"):format(math.ceil(rem))
		end
	end
	return false, 0, 0, "Day"
end

-- Section A canonical signal type
export type MutationSignal = {
	id: string,
	placeId: number,
	jobId: string,
	zone: number,
	zoneName: string,
	mutation: string,
	fruitName: string,
	sizePercent: number,
	position: { x: number, y: number, z: number },
	workerUsername: string,
	detectedAt: number,
	expiresAt: number,
	status: string,
}

local function buildSignal(kind: string, inst: Instance, zone: number, fruitName: string, mutLabel: string, giantPct: number): MutationSignal
	local posVec = Vector3.zero
	pcall(function()
		if inst:IsA("Model") then
			posVec = inst:GetPivot().Position
		elseif inst:IsA("BasePart") then
			posVec = inst.Position
		else
			local bp = inst:FindFirstChildWhichIsA("BasePart", true)
			if bp then posVec = bp.Position end
		end
	end)
	local px, py, pz = round2(posVec.X), round2(posVec.Y), round2(posVec.Z)
	local detectedAt = os.time()
	local expiresAt = 0

	-- Set expiresAt strictly to CurtainNextClose (night forest reset), or 0 (no timer expiry) if unknown
	local _, _, nextCloseServer, _ = getNightInfo()
	if nextCloseServer > 0 then
		local nowServer = w:GetServerTimeNow()
		local remSec = math.floor(nextCloseServer - nowServer)
		if remSec > 15 then
			expiresAt = detectedAt + math.min(remSec, 4 * 3600)
		elseif remSec > 0 then
			expiresAt = detectedAt + 30
		end
	end

	local zNum = math.max(0, math.floor(zone))
	local zName = getZoneName(zNum)
	local cleanFruit = if fruitName ~= "" then fruitName else "Unknown"
	local cleanMut = if mutLabel ~= "" then mutLabel else "Normal"
	local sizePct = math.max(0, round2(tonumber(giantPct) or 0))
	local jobPrefix = if #game.JobId >= 8 then string.sub(game.JobId, 1, 8) else game.JobId
	local sigId = ("%s_z%d_%s_%s_%d_%d_%d"):format(
		jobPrefix,
		zNum,
		slugPart(cleanFruit),
		slugPart(cleanMut),
		math.floor(sizePct),
		math.floor(px),
		math.floor(pz)
	)
	local _ = kind -- kept for logging/clarity
	return {
		id = sigId,
		placeId = game.PlaceId,
		jobId = game.JobId,
		zone = zNum,
		zoneName = zName,
		mutation = cleanMut,
		fruitName = cleanFruit,
		sizePercent = sizePct,
		position = { x = px, y = py, z = pz },
		workerUsername = player.Name,
		detectedAt = detectedAt,
		expiresAt = expiresAt,
		status = "active",
	}
end

-- Matching logic (independent Server & Discord filters)
local function evalMutationFor(inst: Instance, selectedMuts: { [string]: boolean }): (boolean, number, string)
	local raw = inst:GetAttribute("Mutation")
	if type(raw) ~= "string" then
		return false, 0, "Normal"
	end
	local trimmed = trimStr(raw)
	if trimmed == "" or trimmed == "Normal" then
		return false, 0, "Normal"
	end
	local filtering = next(selectedMuts) ~= nil
	local bestRank = 0
	local matchedAny = false
	for part in string.gmatch(trimmed, "[^+]+") do
		local clean = trimStr(part)
		if clean ~= "" and clean ~= "Normal" then
			local r = mutationRank[clean] or 1
			if r > bestRank then bestRank = r end
			if not filtering or selectedMuts[clean] == true then
				matchedAny = true
			end
		end
	end
	return matchedAny, bestRank, trimmed
end

local function matchesTargetFor(
	inst: Instance,
	fruitName: string,
	selectedMuts: { [string]: boolean },
	selectedFruits: { [string]: boolean },
	minGiant: number,
	matchModeIdx: number
): (boolean, number, string, number)
	if next(selectedFruits) ~= nil and selectedFruits[fruitName] ~= true then
		return false, 0, "Normal", 0
	end
	local mutMatched, mutRank, mutLabel = evalMutationFor(inst, selectedMuts)
	local giant = math.max(0, tonumber(inst:GetAttribute("Giant")) or 0)
	local giantEnabled = minGiant > 0
	local giantMatched = giantEnabled and giant >= minGiant
	local mode = MATCH_MODES[matchModeIdx] or "Mut OR Giant"
	local ok = false
	if mode == "Mut Only" then
		ok = mutMatched
	elseif mode == "Giant Only" then
		ok = giantMatched
	elseif mode == "Mut AND Giant" then
		ok = mutMatched and (if giantEnabled then giantMatched else giant >= 100)
	else
		ok = mutMatched or giantMatched
	end
	return ok, mutRank, mutLabel, giant
end

local function sortSignals(list: { MutationSignal })
	table.sort(list, function(a, b)
		local rA = mutationRank[a.mutation] or 0
		local rB = mutationRank[b.mutation] or 0
		if rA ~= rB then return rA > rB end
		if a.sizePercent ~= b.sizePercent then return a.sizePercent > b.sizePercent end
		if a.zone ~= b.zone then return a.zone > b.zone end
		return a.fruitName < b.fruitName
	end)
end

local function scanCurrentForest(): ({ MutationSignal }, { MutationSignal }, number, number)
	local zones = getAvailableZones()
	local maxZone = getMaxZoneForPlayer()
	local expectedPerZone = if treesModule and type(treesModule.PerZone) == "number" then treesModule.PerZone else 5
	local expectedTotal = #zones * expectedPerZone

	local anchorZones: { number } = {}
	for i = 1, #zones, 3 do
		if zones[i] <= maxZone then
			table.insert(anchorZones, zones[i])
		end
	end
	for i = #zones, 1, -1 do
		if zones[i] <= maxZone then
			if anchorZones[#anchorZones] ~= zones[i] then
				table.insert(anchorZones, zones[i])
			end
			break
		end
	end

	local midPos = getZoneCenter(zones[math.max(1, math.floor(#zones / 2))] or 1)
	local centerZ = if midPos and math.abs(midPos.Z) <= 80 then midPos.Z else 0

	local seenTrees: { [Instance]: boolean } = {}
	local seenFruits: { [Instance]: boolean } = {}
	local seenServerIds: { [string]: boolean } = {}
	local seenDiscordIds: { [string]: boolean } = {}
	local serverSignals: { MutationSignal } = {}
	local discordSignals: { MutationSignal } = {}
	local totalTreesStreamed = 0

	local function evalAndPush(source: string, inst: Instance, z: number, fName: string)
		local sOk, _sRank, sMut, sGiant = matchesTargetFor(
			inst, fName, state.selectedMutations, state.selectedFruits, state.minGiantPercent, state.matchModeIdx
		)
		local dOk, _dRank, dMut, dGiant = false, 0, "Normal", 0
		if state.webhookEnabled then
			dOk, _dRank, dMut, dGiant = matchesTargetFor(
				inst, fName, state.discordSelectedMutations, state.discordSelectedFruits, state.discordMinGiantPercent, state.discordMatchModeIdx
			)
		end
		if not sOk and not dOk then
			return
		end
		local sig = buildSignal(source, inst, z, fName, if sOk then sMut else dMut, if sOk then sGiant else dGiant)
		if sOk and not seenServerIds[sig.id] then
			seenServerIds[sig.id] = true
			table.insert(serverSignals, sig)
		end
		if dOk and not seenDiscordIds[sig.id] then
			seenDiscordIds[sig.id] = true
			table.insert(discordSignals, sig)
		end
	end

	local function collectPass()
		for _, tree in ipairs(CollectionService:GetTagged("FruitTree")) do
			if not seenTrees[tree] and tree.Parent ~= nil then
				seenTrees[tree] = true
				totalTreesStreamed += 1
				if tree:GetAttribute("State") == "Standing" then
					local onlyFor = tree:GetAttribute("OnlyFor")
					local z = tonumber(tree:GetAttribute("Zone")) or 0
					if (onlyFor == nil or onlyFor == player.UserId) and z <= maxZone then
						local fName = tostring(tree:GetAttribute("Fruit") or "Unknown")
						evalAndPush("Tree", tree, z, fName)
					end
				end
			end
		end

		if state.includeGroundFruits then
			local gf = w:FindFirstChild("GroundFruits")
			if gf then
				for _, item in ipairs(gf:GetChildren()) do
					if not seenFruits[item] and item.Parent ~= nil then
						seenFruits[item] = true
						local onlyFor = item:GetAttribute("OnlyFor")
						if onlyFor == nil or onlyFor == player.UserId then
							local fName = tostring(item:GetAttribute("Fruit") or "Unknown")
							local z = fruitToZone[fName] or 0
							if z == 0 or z <= maxZone then
								evalAndPush("Ground", item, z, fName)
							end
						end
					end
				end
			end
		end
	end

	collectPass()
	for _, zIdx in ipairs(anchorZones) do
		if not isRunning() then break end
		local zPos = getZoneCenter(zIdx)
		local targetX = if zPos then zPos.X else (if zIdx <= 1 then 127 else 188 + (zIdx - 2) * 56)
		pcall(function()
			player:RequestStreamAroundAsync(Vector3.new(targetX, 5, centerZ), 0.9)
		end)
		collectPass()
	end

	sortSignals(serverSignals)
	sortSignals(discordSignals)

	return serverSignals, discordSignals, totalTreesStreamed, expectedTotal
end

local function formatSignals(list: { MutationSignal }): string
	if #list == 0 then
		return "No matching mutations / Giant found."
	end
	local lines: { string } = {}
	for i = 1, math.min(6, #list) do
		local s = list[i]
		local giantTag = if s.sizePercent > 0 then (" Giant +%d%%"):format(math.floor(s.sizePercent)) else ""
		table.insert(lines, ("%d. %s%s — %s (Z%d %s)"):format(i, s.mutation, giantTag, s.fruitName, s.zone, s.zoneName))
	end
	if #list > 6 then
		table.insert(lines, ("... +%d more"):format(#list - 6))
	end
	return table.concat(lines, "\n")
end

-- Publish 1: Local Mirror (HexaHubV2/worker_signal.json)
local function writeLocalMirror(newSignals: { MutationSignal }): boolean
	if not state.localMirrorEnabled or #newSignals == 0 then
		return false
	end
	local nowUnix = os.time()
	local mergedById: { [string]: MutationSignal } = {}
	local existing = readJsonFile(LOCAL_SIGNAL_PATH)
	if type(existing) == "table" and type(existing.signals) == "table" then
		for _, item in ipairs(existing.signals) do
			if type(item) == "table" and type(item.id) == "string" then
				local exp = tonumber(item.expiresAt) or 0
				if exp == 0 or exp > nowUnix then
					mergedById[item.id] = item
				end
			end
		end
	end
	for _, s in ipairs(newSignals) do
		mergedById[s.id] = s
	end
	local list: { MutationSignal } = {}
	for _, s in pairs(mergedById) do
		table.insert(list, s)
	end
	table.sort(list, function(a, b)
		return (tonumber(a.detectedAt) or 0) > (tonumber(b.detectedAt) or 0)
	end)
	while #list > LOCAL_MIRROR_CAP do
		table.remove(list)
	end
	return writeJsonFile(LOCAL_SIGNAL_PATH, {
		serverTime = nowUnix,
		signals = list,
	})
end

local function clearLocalMirrorJob(targetJobId: string)
	if not state.localMirrorEnabled or targetJobId == "" then
		return
	end
	local existing = readJsonFile(LOCAL_SIGNAL_PATH)
	if type(existing) ~= "table" or type(existing.signals) ~= "table" then
		return
	end
	local kept: { MutationSignal } = {}
	local removed = 0
	for _, item in ipairs(existing.signals) do
		if type(item) == "table" and tostring(item.jobId or "") == targetJobId then
			removed += 1
		elseif type(item) == "table" then
			table.insert(kept, item)
		end
	end
	if removed > 0 then
		writeJsonFile(LOCAL_SIGNAL_PATH, {
			serverTime = os.time(),
			signals = kept,
		})
	end
end

local lastNightAckCycleKey = ""

local function ackServerNightReset(targetJobId: string)
	if targetJobId == "" then
		return
	end
	clearLocalMirrorJob(targetJobId)
	local rawUrl = trimStr(state.dashboardUrl)
	if rawUrl == "" or not string.find(rawUrl, "^https?://") or type(fnRequest) ~= "function" then
		return
	end
	local baseUrl = string.match(rawUrl, "^([^?]+)") or rawUrl
	baseUrl = (string.gsub(baseUrl, "/+$", ""))
	baseUrl = (string.gsub(baseUrl, "/active$", ""))
	baseUrl = (string.gsub(baseUrl, "/ack$", ""))
	baseUrl = (string.gsub(baseUrl, "/+$", ""))
	local ackUrl = baseUrl .. "/ack"

	local keyStr, hwid, clientId = resolveAuthCredentials()
	local headers: { [string]: string } = {
		["Content-Type"] = "application/json",
	}
	if state.workerSecret ~= "" then
		headers["X-Worker-Secret"] = state.workerSecret
		headers["Authorization"] = "Bearer " .. state.workerSecret
	end
	if keyStr ~= "" then
		headers["X-HexaHub-Key"] = keyStr
		if hwid ~= "" then headers["X-HexaHub-Hwid"] = hwid end
		if clientId ~= "" then headers["X-HexaHub-ClientId"] = clientId end
	end
	if state.workerSecret == "" and keyStr == "" then
		return
	end
	local okEnc, body = pcall(HttpService.JSONEncode, HttpService, {
		jobId = targetJobId,
		status = "expired",
		scope = "server",
		reason = "night_reset",
	})
	if okEnc and type(body) == "string" then
		task.spawn(function()
			pcall(fnRequest, {
				Url = ackUrl,
				Method = "POST",
				Headers = headers,
				Body = body,
			})
		end)
	end
end

-- Publish 2: Dashboard API (POST /api/mutations)
local function publishToDashboard(signals: { MutationSignal }): (boolean, string)
	if #signals == 0 then
		return false, "No signals"
	end
	local url = trimStr(state.dashboardUrl)
	if url == "" or not string.find(url, "^https?://") then
		return false, "Dashboard URL empty"
	end
	if type(fnRequest) ~= "function" then
		return false, "Executor lacks HTTP request()"
	end
	if os.clock() < state.dashBackoffUntil then
		return false, ("Backoff %ds"):format(math.ceil(state.dashBackoffUntil - os.clock()))
	end

	local keyStr, hwid, clientId = resolveAuthCredentials()
	local headers: { [string]: string } = {
		["Content-Type"] = "application/json",
	}
	if state.workerSecret ~= "" then
		headers["X-Worker-Secret"] = state.workerSecret
		headers["Authorization"] = "Bearer " .. state.workerSecret
	end
	if keyStr ~= "" then
		headers["X-HexaHub-Key"] = keyStr
		if hwid ~= "" then
			headers["X-HexaHub-Hwid"] = hwid
		end
		if clientId ~= "" then
			headers["X-HexaHub-ClientId"] = clientId
		end
	end

	local okEnc, body = pcall(HttpService.JSONEncode, HttpService, { signals = signals })
	if not okEnc or type(body) ~= "string" then
		return false, "JSON encode failed"
	end

	local okReq, res = pcall(fnRequest, {
		Url = url,
		Method = "POST",
		Headers = headers,
		Body = body,
	})
	local statusCode = if okReq and type(res) == "table" then (tonumber(res.StatusCode or res.statusCode) or 0) else 0
	if okReq and (statusCode >= 200 and statusCode <= 299) then
		state.dashFailStreak = 0
		state.dashBackoffUntil = 0
		state.sentCount += #signals
		state.lastPushStatus = ("OK %d (%d sig)"):format(statusCode, #signals)
		saveConfig()
		return true, state.lastPushStatus
	end

	local errDetail = ""
	if okReq and type(res) == "table" then
		local respBody = if type(res.Body) == "string" then res.Body elseif type(res.body) == "string" then res.body else ""
		if respBody ~= "" then
			local okDec, dec = pcall(HttpService.JSONDecode, HttpService, respBody)
			if okDec and type(dec) == "table" then
				errDetail = tostring(dec.reason or dec.error or dec.message or "")
			end
		end
	end

	state.failedCount += 1
	state.dashFailStreak += 1
	local backoff = if state.dashFailStreak == 1 then 5 elseif state.dashFailStreak == 2 then 15 else 30
	state.dashBackoffUntil = os.clock() + backoff
	if errDetail ~= "" then
		state.lastPushStatus = ("HTTP %d (%s) backoff %ds"):format(statusCode, errDetail, backoff)
		warn("[HexaHub][MutationWorker] Dashboard push failed: HTTP " .. tostring(statusCode) .. " (" .. errDetail .. ")")
	else
		state.lastPushStatus = ("HTTP %d (backoff %ds)"):format(statusCode, backoff)
		warn("[HexaHub][MutationWorker] Dashboard push failed: HTTP " .. tostring(statusCode))
	end
	return false, state.lastPushStatus
end

-- Publish 3: Optional Discord Webhook (Bot relay first for native Join Game button, webhook fallback)
local function sendDiscordWebhook(signals: { MutationSignal }): boolean
	if not state.webhookEnabled or #signals == 0 or type(fnRequest) ~= "function" then
		return false
	end
	local url = trimStr(state.webhookUrl)
	if url == "" or not string.find(url, "^https?://") then
		return false
	end
	local placeIdStr = tostring(game.PlaceId)
	local jobIdStr = tostring(game.JobId or "")
	local titleStr = ("Mutation Found (%d)"):format(#signals)
	local descStr = formatSignals(signals)

	-- 1) Preferred: Bot-backed Dashboard relay (always renders a native Discord Join Game button)
	local baseDash = trimStr(state.dashboardUrl)
	if baseDash == "" then
		baseDash = DEFAULT_DASHBOARD_URL
	end
	baseDash = (string.gsub(baseDash, "/+$", ""))
	baseDash = (string.gsub(baseDash, "/active$", ""))
	baseDash = (string.gsub(baseDash, "/ack$", ""))
	baseDash = (string.gsub(baseDash, "/discord$", ""))
	baseDash = (string.gsub(baseDash, "/+$", ""))
	local relayUrl = baseDash .. "/discord"
	local relayHeaders: { [string]: string } = { ["Content-Type"] = "application/json" }
	if state.workerSecret ~= "" then
		relayHeaders["X-Worker-Secret"] = state.workerSecret
	end
	local okRelay, relayRes = pcall(fnRequest, {
		Url = relayUrl,
		Method = "POST",
		Headers = relayHeaders,
		Body = HttpService:JSONEncode({
			webhookUrl = url,
			title = titleStr,
			description = descStr,
			placeId = game.PlaceId,
			jobId = jobIdStr,
			color = 5763719,
		}),
	})
	if okRelay and type(relayRes) == "table" then
		local rCode = tonumber(relayRes.StatusCode or relayRes.status_code or relayRes.Status) or 0
		if rCode >= 200 and rCode < 300 then
			return true
		end
	end

	-- 2) Fallback: Direct Discord webhook POST (with_components=true + clickable embed link)
	local joinUrl = if jobIdStr ~= ""
		then ("https://hexablox-dashboard.vercel.app/join?placeId=%s&jobId=%s"):format(placeIdStr, HttpService:UrlEncode(jobIdStr))
		else ("https://hexablox-dashboard.vercel.app/join?placeId=%s"):format(placeIdStr)
	local jobFieldValue = if jobIdStr ~= ""
		then ("`%s`\n[Join Game Server](%s)"):format(jobIdStr, joinUrl)
		else ("[Join Game](%s)"):format(joinUrl)
	local payload: { [string]: any } = {
		username = "HexaHub Mutation Worker",
		embeds = {
			{
				title = titleStr,
				description = descStr,
				color = 5763719,
				fields = {
					{ name = "PlaceId", value = placeIdStr, inline = true },
					{ name = "JobId", value = jobFieldValue, inline = false },
				},
				timestamp = (os.date :: any)("!%Y-%m-%dT%H:%M:%SZ"),
			},
		},
		components = {
			{
				type = 1,
				components = {
					{
						type = 2,
						style = 5,
						label = "Join Game",
						url = joinUrl,
					},
				},
			},
		},
	}
	local isDiscordHook = string.find(string.lower(url), "discord%.com/api/webhooks") ~= nil
		or string.find(string.lower(url), "discordapp%.com/api/webhooks") ~= nil
	local postUrl = url
	if isDiscordHook and string.find(string.lower(postUrl), "with_components=", 1, true) == nil then
		postUrl = postUrl .. (if string.find(postUrl, "?", 1, true) then "&" else "?") .. "with_components=true"
	end
	local okReq, res = pcall(fnRequest, {
		Url = postUrl,
		Method = "POST",
		Headers = { ["Content-Type"] = "application/json" },
		Body = HttpService:JSONEncode(payload),
	})
	local code = if okReq and type(res) == "table" then (tonumber(res.StatusCode or res.status_code or res.Status) or 0) else 0
	if code >= 200 and code < 300 then
		return true
	end
	if code == 400 and payload.components ~= nil then
		payload.components = nil
		local okFb, resFb = pcall(fnRequest, {
			Url = url,
			Method = "POST",
			Headers = { ["Content-Type"] = "application/json" },
			Body = HttpService:JSONEncode(payload),
		})
		local fbCode = if okFb and type(resFb) == "table" then (tonumber(resFb.StatusCode or resFb.status_code or resFb.Status) or 0) else 0
		return fbCode >= 200 and fbCode < 300
	end
	return false
end

-- Server list fetch + anti-429 backoff
local function fetchPublicServers(): { string }
	local nowUnix = os.time()
	local cached = readJsonFile(SERVERS_PATH)
	if type(cached) == "table" and type(cached.fetchedAt) == "number" and (nowUnix - cached.fetchedAt) < SERVER_CACHE_TTL_SEC and type(cached.ids) == "table" and #cached.ids > 0 then
		return cached.ids
	end
	if os.clock() < state.httpBackoffUntil then
		return if type(cached) == "table" and type(cached.ids) == "table" then cached.ids else {}
	end

	local url = ("https://games.roblox.com/v1/games/%d/servers/Public?sortOrder=Asc&limit=100"):format(game.PlaceId)
	local bodyStr: string? = nil
	local statusCode = 0
	if type(fnRequest) == "function" then
		local okReq, res = pcall(fnRequest, { Url = url, Method = "GET" })
		if okReq and type(res) == "table" then
			statusCode = tonumber(res.StatusCode or res.statusCode) or 0
			if type(res.Body) == "string" then
				bodyStr = res.Body
			elseif type(res.body) == "string" then
				bodyStr = res.body
			end
		end
	end
	if not bodyStr and statusCode ~= 429 then
		local okGet, raw = pcall(function()
			return (game :: any):HttpGet(url)
		end)
		if okGet and type(raw) == "string" then
			bodyStr = raw
		end
	end
	if statusCode == 429 or not bodyStr or bodyStr == "" then
		state.httpFailStreak += 1
		local backoff = if state.httpFailStreak == 1 then 15 elseif state.httpFailStreak == 2 then 30 else 60
		state.httpBackoffUntil = os.clock() + backoff
		return if type(cached) == "table" and type(cached.ids) == "table" then cached.ids else {}
	end

	local okDec, parsed = pcall(HttpService.JSONDecode, HttpService, bodyStr)
	if okDec and type(parsed) == "table" and type(parsed.data) == "table" then
		local ids: { string } = {}
		for _, s in ipairs(parsed.data) do
			if type(s) == "table" and type(s.id) == "string" and s.id ~= "" then
				local playing = tonumber(s.playing) or 0
				local maxP = tonumber(s.maxPlayers) or 0
				if maxP > 0 and playing < maxP and playing >= 1 then
					table.insert(ids, s.id)
				end
			end
		end
		state.httpFailStreak = 0
		state.httpBackoffUntil = 0
		if #ids > 0 then
			writeJsonFile(SERVERS_PATH, { fetchedAt = nowUnix, ids = ids })
		end
		return ids
	end
	return {}
end

local function pickNextServerId(): string?
	reloadVisitedFromDisk()
	local workers = readActiveWorkers()
	local occupied: { [string]: boolean } = {}
	for k, entry in pairs(workers) do
		if k ~= myWorkerKey and type(entry.jobId) == "string" and entry.jobId ~= "" then
			occupied[entry.jobId] = true
		end
	end
	local ids = fetchPublicServers()
	local candidates: { string } = {}
	for _, jid in ipairs(ids) do
		if jid ~= game.JobId and not occupied[jid] and not visitedMap[jid] then
			table.insert(candidates, jid)
		end
	end
	if #candidates == 0 then
		for _, jid in ipairs(ids) do
			if jid ~= game.JobId and not occupied[jid] then
				table.insert(candidates, jid)
			end
		end
	end
	if #candidates == 0 then
		return nil
	end
	return candidates[math.random(1, #candidates)]
end

local teleportQueued = false

local function warmLocalScriptCache()
	if not state.autoResume or type(fnWriteFile) ~= "function" then
		return
	end
	local url = trimStr(state.workerScriptUrl)
	local src: string? = nil
	if url ~= "" and string.find(url, "^https?://") then
		local bustUrl = url .. (if string.find(url, "?", 1, true) then "&t=" else "?t=") .. tostring(os.time())
		if type(fnRequest) == "function" then
			local okReq, res = pcall(fnRequest, { Url = bustUrl, Method = "GET" })
			if okReq and type(res) == "table" then
				local sc = tonumber(res.StatusCode or res.statusCode) or 0
				local b = if type(res.Body) == "string" then res.Body elseif type(res.body) == "string" then res.body else ""
				if (sc == 0 or (sc >= 200 and sc <= 299)) and #b > 500 then
					src = b
				end
			end
		end
		if not src then
			local okGet, raw = pcall(function()
				return (game :: any):HttpGet(bustUrl)
			end)
			if okGet and type(raw) == "string" and #raw > 500 then
				src = raw
			end
		end
	end
	if not src and type(_G.__HexaMutationWorkerSource) == "string" and #_G.__HexaMutationWorkerSource > 500 then
		src = _G.__HexaMutationWorkerSource
	end
	if src then
		ensureDir()
		pcall(fnWriteFile, SCRIPT_CACHE_PATH, src)
	end
end

local function buildResumeBootstrapCode(): string
	local remoteUrl = trimStr(state.workerScriptUrl)
	if remoteUrl == "" then
		remoteUrl = DEFAULT_WORKER_SCRIPT_URL
	end
	return ([[task.spawn(function()
	if not game:IsLoaded() then game.Loaded:Wait() end
	task.wait(1.2)
	local p = %q
	local u = %q
	local ls = loadstring
	local src = nil
	-- Remote-first fetch so workers always auto-update on server hop
	if u ~= "" then
		local bu = u .. (string.find(u, "?", 1, true) and "&t=" or "?t=") .. tostring(os.time())
		local rf = request or http_request or (type(http) == "table" and http.request)
		if type(rf) == "function" then
			local okReq, res = pcall(rf, { Url = bu, Method = "GET" })
			if okReq and type(res) == "table" then
				local sc = tonumber(res.StatusCode or res.statusCode) or 0
				local b = type(res.Body) == "string" and res.Body or (type(res.body) == "string" and res.body or "")
				if (sc == 0 or (sc >= 200 and sc <= 299)) and #b > 500 then src = b end
			end
		end
		if not src then
			local okG, rawG = pcall(function() return game:HttpGet(bu) end)
			if okG and type(rawG) == "string" and #rawG > 500 then src = rawG end
		end
		if src and type(writefile) == "function" then
			if type(isfolder) == "function" and type(makefolder) == "function" then
				local okF, exF = pcall(isfolder, "HexaHubV2")
				if okF and not exF then pcall(makefolder, "HexaHubV2") end
			end
			pcall(writefile, p, src)
		end
	end
	-- Fallback to local cache only if remote fetch failed
	if not src and type(isfile) == "function" and type(readfile) == "function" then
		local okEx, ex = pcall(isfile, p)
		if okEx and ex then
			local okR, raw = pcall(readfile, p)
			if okR and type(raw) == "string" and #raw > 500 then src = raw end
		end
	end
	if src and type(ls) == "function" then
		local fn, err = ls(src)
		if fn then
			local okRun, runErr = pcall(fn)
			if not okRun then warn("[HexaHub][WorkerResume] runtime: " .. tostring(runErr)) end
		else
			warn("[HexaHub][WorkerResume] compile: " .. tostring(err))
		end
	else
		warn("[HexaHub][WorkerResume] No worker source found to resume")
	end
end)]]):format(SCRIPT_CACHE_PATH, remoteUrl)
end

local function queueResumeOnTeleport()
	if not state.autoResume or type(fnQueueTeleport) ~= "function" or teleportQueued then
		return
	end
	if type(_G.__HexaMutationWorkerSource) == "string" and #_G.__HexaMutationWorkerSource > 500 and type(fnWriteFile) == "function" then
		ensureDir()
		pcall(fnWriteFile, SCRIPT_CACHE_PATH, _G.__HexaMutationWorkerSource)
	end
	local code = buildResumeBootstrapCode()
	local okQ = pcall(fnQueueTeleport, code)
	if okQ then
		teleportQueued = true
	end
end

task.spawn(warmLocalScriptCache)

local onTpConn = player.OnTeleport:Connect(function(tpState: Enum.TeleportState)
	if tpState == Enum.TeleportState.Started and state.running and state.autoResume and not teleportQueued then
		queueResumeOnTeleport()
	end
end)

local function hopToNextServer(reason: string)
	if state.hopping then
		return
	end
	state.hopping = true
	markJobVisited(game.JobId)
	state.hopsCount += 1
	saveConfig()

	local nextId = pickNextServerId()
	if nextId then
		syncWorkerRegistry(nextId)
	end
	state.statusText = reason .. (if nextId then (" -> Hop " .. string.sub(nextId, 1, 8)) else " -> Rejoin")
	queueResumeOnTeleport()

	if nextId then
		pcall(TeleportService.TeleportToPlaceInstance, TeleportService, game.PlaceId, nextId, player)
	else
		pcall(TeleportService.Teleport, TeleportService, game.PlaceId, player)
	end
	task.delay(8, function()
		state.hopping = false
	end)
end

local function scanAndPublish(manual: boolean?): { MutationSignal }
	if state.scanning then
		return {}
	end
	state.scanning = true
	state.statusText = if manual then "Scanning (manual)..." else "Scanning forest..."
	local serverSignals, discordSignals, streamed, expected = scanCurrentForest()
	state.scanning = false

	if #serverSignals > 0 or #discordSignals > 0 then
		local mirrored = false
		local dashStatus = "0"
		if #serverSignals > 0 then
			mirrored = writeLocalMirror(serverSignals)
			local dashOk, dashMsg = publishToDashboard(serverSignals)
			dashStatus = if dashOk then ("%d(%s)"):format(#serverSignals, dashMsg) else ("FAIL(%s)"):format(dashMsg)
		end

		local discordStatus = "OFF"
		if state.webhookEnabled then
			if #discordSignals > 0 then
				local dcOk = sendDiscordWebhook(discordSignals)
				discordStatus = if dcOk then ("%d OK"):format(#discordSignals) else ("%d FAIL"):format(#discordSignals)
			else
				discordStatus = "0"
			end
		end

		local previewLines: { string } = {}
		if #serverSignals > 0 then
			table.insert(previewLines, ("[Server: %d]\n%s"):format(#serverSignals, formatSignals(serverSignals)))
		else
			table.insert(previewLines, "[Server: 0]")
		end
		if state.webhookEnabled then
			if #discordSignals > 0 then
				table.insert(previewLines, ("[Discord: %d]\n%s"):format(#discordSignals, formatSignals(discordSignals)))
			else
				table.insert(previewLines, "[Discord: 0]")
			end
		end
		state.lastResultText = table.concat(previewLines, "\n")
		state.statusText = ("Dash: %s | DC: %s | Mirror: %s"):format(
			dashStatus,
			discordStatus,
			if mirrored then "OK" else (if #serverSignals > 0 then "OFF" else "-")
		)
	else
		state.lastResultText = formatSignals({})
		state.statusText = ("No match (%d/%d trees)"):format(streamed, expected)
	end
	return if #serverSignals > 0 then serverSignals else discordSignals
end

-- Expose minimal diagnostic API for MCP testing
local WorkerAPI = {
	buildSignal = buildSignal,
	scanAndPublish = scanAndPublish,
	writeLocalMirror = writeLocalMirror,
	publishToDashboard = publishToDashboard,
	getState = function() return state end,
}
_G.__HexaMutationWorkerAPI = WorkerAPI

-- Teleport failure backoff
local tpFailConn = TeleportService.TeleportInitFailed:Connect(function(p: Player, _res: Enum.TeleportResult, msg: string)
	if p == player then
		state.hopping = false
		teleportQueued = false
		state.httpFailStreak += 1
		local backoff = if state.httpFailStreak == 1 then 15 elseif state.httpFailStreak == 2 then 30 else 60
		state.httpBackoffUntil = os.clock() + backoff
		state.statusText = ("TP failed: %s (backoff %ds)"):format(tostring(msg), backoff)
	end
end)

-- Compact Draggable UI (safe parent fallback chain)
local function attachWorkerGui(gui: ScreenGui)
	local hui: Instance? = nil
	if type(fnGetHui) == "function" then
		local okH, resH = pcall(fnGetHui)
		if okH and typeof(resH) == "Instance" then
			hui = resH
		end
	end
	local pg: Instance? = player:FindFirstChildOfClass("PlayerGui")
	if not pg then
		local okPg, resPg = pcall(function() return player:WaitForChild("PlayerGui", 5) end)
		if okPg and typeof(resPg) == "Instance" then
			pg = resPg
		end
	end
	local targets: { Instance? } = { hui, CoreGui, pg }
	for _, target in ipairs(targets) do
		if target then
			local old = target:FindFirstChild("HexaHubMutationWorkerUI")
			if old then
				pcall(function() old:Destroy() end)
			end
		end
	end
	for _, target in ipairs(targets) do
		if target then
			pcall(function()
				gui.Parent = target
			end)
			if gui.Parent ~= nil then
				return
			end
		end
	end
end

local screenGui = Instance.new("ScreenGui")
screenGui.Name = "HexaHubMutationWorkerUI"
screenGui.ResetOnSpawn = false
screenGui.IgnoreGuiInset = true
screenGui.DisplayOrder = 1000000002
screenGui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling
attachWorkerGui(screenGui)

local frame = Instance.new("Frame")
frame.Size = UDim2.fromOffset(390, 490)
frame.Position = UDim2.new(0, 28, 0.5, -245)
frame.BackgroundColor3 = Color3.fromRGB(18, 21, 29)
frame.BorderSizePixel = 0
frame.Parent = screenGui
Instance.new("UICorner", frame).CornerRadius = UDim.new(0, 8)
local fStroke = Instance.new("UIStroke")
fStroke.Color = Color3.fromRGB(60, 70, 96)
fStroke.Parent = frame

local hdr = Instance.new("Frame")
hdr.Size = UDim2.new(1, 0, 0, 34)
hdr.BackgroundColor3 = Color3.fromRGB(26, 30, 42)
hdr.BorderSizePixel = 0
hdr.Parent = frame
Instance.new("UICorner", hdr).CornerRadius = UDim.new(0, 8)

local titleLbl = Instance.new("TextLabel")
titleLbl.Size = UDim2.new(1, -46, 1, 0)
titleLbl.Position = UDim2.fromOffset(12, 0)
titleLbl.BackgroundTransparency = 1
titleLbl.Text = "HexaHub — Mutation Worker (Schema A)"
titleLbl.TextColor3 = Color3.fromRGB(235, 240, 255)
titleLbl.TextSize = 13
titleLbl.Font = Enum.Font.GothamBold
titleLbl.TextXAlignment = Enum.TextXAlignment.Left
titleLbl.Parent = hdr

local closeBtn = Instance.new("TextButton")
closeBtn.Size = UDim2.fromOffset(26, 24)
closeBtn.Position = UDim2.new(1, -31, 0, 5)
closeBtn.BackgroundColor3 = Color3.fromRGB(165, 52, 52)
closeBtn.Text = "X"
closeBtn.TextColor3 = Color3.new(1, 1, 1)
closeBtn.TextSize = 12
closeBtn.Font = Enum.Font.GothamBold
closeBtn.Parent = hdr
Instance.new("UICorner", closeBtn).CornerRadius = UDim.new(0, 5)

local dragging = false
local dragStart = Vector3.zero
local startPos = frame.Position
local inputChangedConn: RBXScriptConnection? = nil
hdr.InputBegan:Connect(function(inp)
	if inp.UserInputType == Enum.UserInputType.MouseButton1 or inp.UserInputType == Enum.UserInputType.Touch then
		dragging = true
		dragStart = inp.Position
		startPos = frame.Position
	end
end)
hdr.InputEnded:Connect(function(inp)
	if inp.UserInputType == Enum.UserInputType.MouseButton1 or inp.UserInputType == Enum.UserInputType.Touch then
		dragging = false
	end
end)
inputChangedConn = UserInputService.InputChanged:Connect(function(inp)
	if dragging and (inp.UserInputType == Enum.UserInputType.MouseMovement or inp.UserInputType == Enum.UserInputType.Touch) then
		local d = inp.Position - dragStart
		frame.Position = UDim2.new(startPos.X.Scale, startPos.X.Offset + d.X, startPos.Y.Scale, startPos.Y.Offset + d.Y)
	end
end)

local scroll = Instance.new("ScrollingFrame")
scroll.Size = UDim2.new(1, -16, 1, -46)
scroll.Position = UDim2.fromOffset(8, 40)
scroll.BackgroundTransparency = 1
scroll.BorderSizePixel = 0
scroll.ScrollBarThickness = 4
scroll.AutomaticCanvasSize = Enum.AutomaticSize.Y
scroll.CanvasSize = UDim2.new(0, 0, 0, 0)
scroll.Parent = frame
local lay = Instance.new("UIListLayout")
lay.Padding = UDim.new(0, 6)
lay.SortOrder = Enum.SortOrder.LayoutOrder
lay.Parent = scroll

local orderSeq = 0
local function nextOrder(): number
	orderSeq += 1
	return orderSeq
end

local statusLbl = Instance.new("TextLabel")
statusLbl.LayoutOrder = nextOrder()
statusLbl.Size = UDim2.new(1, -4, 0, 46)
statusLbl.BackgroundColor3 = Color3.fromRGB(26, 30, 42)
statusLbl.TextColor3 = Color3.fromRGB(210, 224, 255)
statusLbl.TextSize = 11
statusLbl.Font = Enum.Font.Gotham
statusLbl.TextWrapped = true
statusLbl.TextXAlignment = Enum.TextXAlignment.Left
statusLbl.TextYAlignment = Enum.TextYAlignment.Top
statusLbl.Parent = scroll
Instance.new("UICorner", statusLbl).CornerRadius = UDim.new(0, 6)

local resultLbl = Instance.new("TextLabel")
resultLbl.LayoutOrder = nextOrder()
resultLbl.Size = UDim2.new(1, -4, 0, 64)
resultLbl.BackgroundColor3 = Color3.fromRGB(22, 26, 36)
resultLbl.TextColor3 = Color3.fromRGB(168, 230, 180)
resultLbl.TextSize = 10
resultLbl.Font = Enum.Font.Code
resultLbl.TextWrapped = true
resultLbl.TextXAlignment = Enum.TextXAlignment.Left
resultLbl.TextYAlignment = Enum.TextYAlignment.Top
resultLbl.Parent = scroll
Instance.new("UICorner", resultLbl).CornerRadius = UDim.new(0, 6)

local function makeInput(label: string, initial: string, onCommit: (string) -> ())
	local box = Instance.new("TextBox")
	box.LayoutOrder = nextOrder()
	box.Size = UDim2.new(1, -4, 0, 28)
	box.BackgroundColor3 = Color3.fromRGB(30, 35, 48)
	box.TextColor3 = Color3.fromRGB(235, 240, 255)
	box.PlaceholderText = label
	box.Text = initial
	box.TextSize = 10
	box.Font = Enum.Font.Gotham
	box.ClearTextOnFocus = false
	box.TextXAlignment = Enum.TextXAlignment.Left
	box.Parent = scroll
	Instance.new("UICorner", box).CornerRadius = UDim.new(0, 5)
	box.FocusLost:Connect(function()
		onCommit(trimStr(box.Text))
		saveConfig()
	end)
end

local function makeToggleBtn(getText: () -> string, getOn: () -> boolean, onClick: () -> ()): TextButton
	local btn = Instance.new("TextButton")
	btn.LayoutOrder = nextOrder()
	btn.Size = UDim2.new(1, -4, 0, 26)
	btn.TextSize = 11
	btn.Font = Enum.Font.GothamBold
	btn.TextColor3 = Color3.new(1, 1, 1)
	btn.Parent = scroll
	Instance.new("UICorner", btn).CornerRadius = UDim.new(0, 5)
	local function refresh()
		btn.Text = getText()
		btn.BackgroundColor3 = if getOn() then Color3.fromRGB(46, 139, 87) else Color3.fromRGB(44, 50, 68)
	end
	refresh()
	btn.MouseButton1Click:Connect(function()
		onClick()
		saveConfig()
		refresh()
	end)
	return btn
end

makeInput("Dashboard API URL (POST /api/mutations)", state.dashboardUrl, function(v)
	state.dashboardUrl = if v ~= "" then v else DEFAULT_DASHBOARD_URL
end)
makeInput("Worker Secret (optional X-Worker-Secret)", state.workerSecret, function(v)
	state.workerSecret = v
end)
makeInput("Discord Webhook URL (optional)", state.webhookUrl, function(v)
	state.webhookUrl = v
end)

-- Independent 2-tab Filter UI: Server (Dashboard) vs Discord Webhook
local activeFilterTab: "server" | "discord" = "server"
local fruitsExpanded = false

local function countBoolSet(tbl: { [string]: boolean }): number
	local n = 0
	for _, v in pairs(tbl) do
		if v == true then n += 1 end
	end
	return n
end

local function getActiveMuts(): { [string]: boolean }
	return if activeFilterTab == "discord" then state.discordSelectedMutations else state.selectedMutations
end

local function getActiveFruits(): { [string]: boolean }
	return if activeFilterTab == "discord" then state.discordSelectedFruits else state.selectedFruits
end

local function getActiveMinGiant(): number
	return if activeFilterTab == "discord" then state.discordMinGiantPercent else state.minGiantPercent
end

local function setActiveMinGiant(val: number)
	if activeFilterTab == "discord" then
		state.discordMinGiantPercent = val
	else
		state.minGiantPercent = val
	end
end

local function getActiveMatchModeIdx(): number
	return if activeFilterTab == "discord" then state.discordMatchModeIdx else state.matchModeIdx
end

local function setActiveMatchModeIdx(val: number)
	if activeFilterTab == "discord" then
		state.discordMatchModeIdx = val
	else
		state.matchModeIdx = val
	end
end

local filterTabRow = Instance.new("Frame")
filterTabRow.LayoutOrder = nextOrder()
filterTabRow.Size = UDim2.new(1, -4, 0, 28)
filterTabRow.BackgroundTransparency = 1
filterTabRow.Parent = scroll

local serverTabBtn = Instance.new("TextButton")
serverTabBtn.Size = UDim2.new(0.5, -2, 1, 0)
serverTabBtn.Position = UDim2.fromOffset(0, 0)
serverTabBtn.TextSize = 10
serverTabBtn.Font = Enum.Font.GothamBold
serverTabBtn.TextColor3 = Color3.new(1, 1, 1)
serverTabBtn.Parent = filterTabRow
Instance.new("UICorner", serverTabBtn).CornerRadius = UDim.new(0, 5)

local discordTabBtn = Instance.new("TextButton")
discordTabBtn.Size = UDim2.new(0.5, -2, 1, 0)
discordTabBtn.Position = UDim2.new(0.5, 2, 0, 0)
discordTabBtn.TextSize = 10
discordTabBtn.Font = Enum.Font.GothamBold
discordTabBtn.TextColor3 = Color3.new(1, 1, 1)
discordTabBtn.Parent = filterTabRow
Instance.new("UICorner", discordTabBtn).CornerRadius = UDim.new(0, 5)

local filterActionRow = Instance.new("Frame")
filterActionRow.LayoutOrder = nextOrder()
filterActionRow.Size = UDim2.new(1, -4, 0, 22)
filterActionRow.BackgroundTransparency = 1
filterActionRow.Parent = scroll

local clearFilterBtn = Instance.new("TextButton")
clearFilterBtn.Size = UDim2.new(0.46, -2, 1, 0)
clearFilterBtn.Position = UDim2.fromOffset(0, 0)
clearFilterBtn.BackgroundColor3 = Color3.fromRGB(80, 42, 48)
clearFilterBtn.Text = "Clear Active Filters"
clearFilterBtn.TextSize = 9
clearFilterBtn.Font = Enum.Font.GothamBold
clearFilterBtn.TextColor3 = Color3.fromRGB(255, 220, 220)
clearFilterBtn.Parent = filterActionRow
Instance.new("UICorner", clearFilterBtn).CornerRadius = UDim.new(0, 4)

local copyFilterBtn = Instance.new("TextButton")
copyFilterBtn.Size = UDim2.new(0.54, -2, 1, 0)
copyFilterBtn.Position = UDim2.new(0.46, 2, 0, 0)
copyFilterBtn.BackgroundColor3 = Color3.fromRGB(48, 56, 86)
copyFilterBtn.Text = "Copy Server -> Discord"
copyFilterBtn.TextSize = 9
copyFilterBtn.Font = Enum.Font.GothamBold
copyFilterBtn.TextColor3 = Color3.fromRGB(220, 230, 255)
copyFilterBtn.Parent = filterActionRow
Instance.new("UICorner", copyFilterBtn).CornerRadius = UDim.new(0, 4)

local mutHeader = Instance.new("TextLabel")
mutHeader.LayoutOrder = nextOrder()
mutHeader.Size = UDim2.new(1, -4, 0, 18)
mutHeader.BackgroundTransparency = 1
mutHeader.TextColor3 = Color3.fromRGB(165, 178, 210)
mutHeader.TextSize = 10
mutHeader.Font = Enum.Font.GothamBold
mutHeader.TextXAlignment = Enum.TextXAlignment.Left
mutHeader.Parent = scroll

local mutGridFrame = Instance.new("Frame")
mutGridFrame.LayoutOrder = nextOrder()
mutGridFrame.Size = UDim2.new(1, -4, 0, 0)
mutGridFrame.AutomaticSize = Enum.AutomaticSize.Y
mutGridFrame.BackgroundTransparency = 1
mutGridFrame.Parent = scroll
local mutGrid = Instance.new("UIGridLayout")
mutGrid.CellSize = UDim2.fromOffset(118, 22)
mutGrid.CellPadding = UDim2.fromOffset(4, 4)
mutGrid.Parent = mutGridFrame

local mutRepainters: { () -> () } = {}
for _, mName in ipairs(mutationOptions) do
	local mb = Instance.new("TextButton")
	mb.TextSize = 10
	mb.Font = Enum.Font.GothamMedium
	mb.TextColor3 = Color3.new(1, 1, 1)
	mb.Parent = mutGridFrame
	Instance.new("UICorner", mb).CornerRadius = UDim.new(0, 4)
	local function paint()
		local tbl = getActiveMuts()
		local on = tbl[mName] == true
		mb.Text = (if on then "[x] " else "[ ] ") .. mName
		mb.BackgroundColor3 = if on
			then (if activeFilterTab == "discord" then Color3.fromRGB(88, 101, 242) else Color3.fromRGB(99, 102, 241))
			else Color3.fromRGB(36, 42, 58)
	end
	table.insert(mutRepainters, paint)
	mb.MouseButton1Click:Connect(function()
		local tbl = getActiveMuts()
		if tbl[mName] then
			tbl[mName] = nil
		else
			tbl[mName] = true
		end
		saveConfig()
		paint()
	end)
end

local fruitToggleBtn = Instance.new("TextButton")
fruitToggleBtn.LayoutOrder = nextOrder()
fruitToggleBtn.Size = UDim2.new(1, -4, 0, 24)
fruitToggleBtn.BackgroundColor3 = Color3.fromRGB(34, 40, 56)
fruitToggleBtn.TextColor3 = Color3.fromRGB(220, 232, 255)
fruitToggleBtn.TextSize = 10
fruitToggleBtn.Font = Enum.Font.GothamBold
fruitToggleBtn.TextXAlignment = Enum.TextXAlignment.Left
fruitToggleBtn.Parent = scroll
Instance.new("UICorner", fruitToggleBtn).CornerRadius = UDim.new(0, 5)

local fruitGridFrame = Instance.new("Frame")
fruitGridFrame.LayoutOrder = nextOrder()
fruitGridFrame.Size = UDim2.new(1, -4, 0, 0)
fruitGridFrame.AutomaticSize = Enum.AutomaticSize.Y
fruitGridFrame.BackgroundTransparency = 1
fruitGridFrame.Visible = fruitsExpanded
fruitGridFrame.Parent = scroll
local fruitGrid = Instance.new("UIGridLayout")
fruitGrid.CellSize = UDim2.fromOffset(118, 22)
fruitGrid.CellPadding = UDim2.fromOffset(4, 4)
fruitGrid.Parent = fruitGridFrame

local fruitRepainters: { () -> () } = {}
for _, fName in ipairs(fruitOptions) do
	local fb = Instance.new("TextButton")
	fb.TextSize = 9
	fb.Font = Enum.Font.GothamMedium
	fb.TextColor3 = Color3.new(1, 1, 1)
	fb.TextTruncate = Enum.TextTruncate.AtEnd
	fb.Parent = fruitGridFrame
	Instance.new("UICorner", fb).CornerRadius = UDim.new(0, 4)
	local zNum = fruitToZone[fName]
	local shortLbl = if zNum and zNum > 0 then ("Z%d %s"):format(zNum, fName) else fName
	local function paint()
		local tbl = getActiveFruits()
		local on = tbl[fName] == true
		fb.Text = (if on then "[x] " else "[ ] ") .. shortLbl
		fb.BackgroundColor3 = if on
			then Color3.fromRGB(16, 152, 118)
			else Color3.fromRGB(36, 42, 58)
	end
	table.insert(fruitRepainters, paint)
	fb.MouseButton1Click:Connect(function()
		local tbl = getActiveFruits()
		if tbl[fName] then
			tbl[fName] = nil
		else
			tbl[fName] = true
		end
		saveConfig()
		paint()
	end)
end

local minGiantBtn: TextButton
local matchModeBtn: TextButton

local function refreshFilterUI()
	local sMutC = countBoolSet(state.selectedMutations)
	local sFrtC = countBoolSet(state.selectedFruits)
	local dMutC = countBoolSet(state.discordSelectedMutations)
	local dFrtC = countBoolSet(state.discordSelectedFruits)
	local sTag = (if sMutC == 0 then "All" else tostring(sMutC)) .. "M/" .. (if sFrtC == 0 then "All" else tostring(sFrtC)) .. "F"
	local dTag = (if dMutC == 0 then "All" else tostring(dMutC)) .. "M/" .. (if dFrtC == 0 then "All" else tostring(dFrtC)) .. "F"
	serverTabBtn.Text = ("Server (%s)"):format(sTag)
	discordTabBtn.Text = ("Discord (%s)"):format(dTag)
	serverTabBtn.BackgroundColor3 = if activeFilterTab == "server" then Color3.fromRGB(99, 102, 241) else Color3.fromRGB(32, 38, 54)
	discordTabBtn.BackgroundColor3 = if activeFilterTab == "discord" then Color3.fromRGB(88, 101, 242) else Color3.fromRGB(32, 38, 54)

	local labelPrefix = if activeFilterTab == "discord" then "[Discord]" else "[Server]"
	mutHeader.Text = ("%s Target Mutations (empty = all non-Normal):"):format(labelPrefix)
	local activeFCount = countBoolSet(getActiveFruits())
	fruitToggleBtn.Text = ("  %s Target Fruits (%s)  [%s]"):format(
		labelPrefix,
		if activeFCount == 0 then "All Fruits" else (tostring(activeFCount) .. " selected"),
		if fruitsExpanded then "Hide" else "Show"
	)
	fruitGridFrame.Visible = fruitsExpanded
	for _, fn in ipairs(mutRepainters) do fn() end
	for _, fn in ipairs(fruitRepainters) do fn() end
	if minGiantBtn then
		local mg = getActiveMinGiant()
		minGiantBtn.Text = ("%s Min Giant: %s"):format(labelPrefix, if mg > 0 then (tostring(mg) .. "%") else "Off")
		minGiantBtn.BackgroundColor3 = if mg > 0 then Color3.fromRGB(46, 139, 87) else Color3.fromRGB(44, 50, 68)
	end
	if matchModeBtn then
		local mm = MATCH_MODES[getActiveMatchModeIdx()] or "Mut OR Giant"
		matchModeBtn.Text = ("%s Match Mode: %s"):format(labelPrefix, mm)
		matchModeBtn.BackgroundColor3 = Color3.fromRGB(46, 139, 87)
	end
end

serverTabBtn.MouseButton1Click:Connect(function()
	activeFilterTab = "server"
	refreshFilterUI()
end)
discordTabBtn.MouseButton1Click:Connect(function()
	activeFilterTab = "discord"
	refreshFilterUI()
end)
fruitToggleBtn.MouseButton1Click:Connect(function()
	fruitsExpanded = not fruitsExpanded
	refreshFilterUI()
end)
clearFilterBtn.MouseButton1Click:Connect(function()
	table.clear(getActiveMuts())
	table.clear(getActiveFruits())
	setActiveMinGiant(0)
	saveConfig()
	refreshFilterUI()
end)
copyFilterBtn.MouseButton1Click:Connect(function()
	table.clear(state.discordSelectedMutations)
	for k, v in pairs(state.selectedMutations) do
		if v then state.discordSelectedMutations[k] = true end
	end
	table.clear(state.discordSelectedFruits)
	for k, v in pairs(state.selectedFruits) do
		if v then state.discordSelectedFruits[k] = true end
	end
	state.discordMinGiantPercent = state.minGiantPercent
	state.discordMatchModeIdx = state.matchModeIdx
	activeFilterTab = "discord"
	saveConfig()
	refreshFilterUI()
	state.statusText = "Copied Server filters -> Discord"
end)

minGiantBtn = makeToggleBtn(
	function()
		local mg = getActiveMinGiant()
		local p = if activeFilterTab == "discord" then "[Discord]" else "[Server]"
		return ("%s Min Giant: %s"):format(p, if mg > 0 then (tostring(mg) .. "%") else "Off")
	end,
	function() return getActiveMinGiant() > 0 end,
	function()
		local cur = getActiveMinGiant()
		local curIdx = 1
		for i, v in ipairs(GIANT_PRESETS) do
			if v == cur then curIdx = i; break end
		end
		setActiveMinGiant(GIANT_PRESETS[(curIdx % #GIANT_PRESETS) + 1])
		refreshFilterUI()
	end
)
matchModeBtn = makeToggleBtn(
	function()
		local mm = MATCH_MODES[getActiveMatchModeIdx()] or "Mut OR Giant"
		local p = if activeFilterTab == "discord" then "[Discord]" else "[Server]"
		return ("%s Match Mode: %s"):format(p, mm)
	end,
	function() return true end,
	function()
		setActiveMatchModeIdx((getActiveMatchModeIdx() % #MATCH_MODES) + 1)
		refreshFilterUI()
	end
)
-- Hook tab counters to update when any mutation/fruit button is clicked
for _, ch in ipairs(mutGridFrame:GetChildren()) do
	if ch:IsA("TextButton") then
		ch.MouseButton1Click:Connect(refreshFilterUI)
	end
end
for _, ch in ipairs(fruitGridFrame:GetChildren()) do
	if ch:IsA("TextButton") then
		ch.MouseButton1Click:Connect(refreshFilterUI)
	end
end
refreshFilterUI()
makeToggleBtn(
	function() return "Auto Hop: " .. (if state.autoHop then "ON" else "OFF") end,
	function() return state.autoHop end,
	function() state.autoHop = not state.autoHop end
)
makeToggleBtn(
	function() return "Auto-Resume After Hop: " .. (if state.autoResume then "ON" else "OFF") end,
	function() return state.autoResume end,
	function()
		state.autoResume = not state.autoResume
		if state.autoResume then
			task.spawn(warmLocalScriptCache)
		elseif type(fnClearQueueTeleport) == "function" then
			teleportQueued = false
			pcall(fnClearQueueTeleport)
		end
	end
)
makeToggleBtn(
	function() return "Local Mirror (worker_signal.json): " .. (if state.localMirrorEnabled then "ON" else "OFF") end,
	function() return state.localMirrorEnabled end,
	function() state.localMirrorEnabled = not state.localMirrorEnabled end
)
makeToggleBtn(
	function() return "Discord Webhook: " .. (if state.webhookEnabled then "ON" else "OFF") end,
	function() return state.webhookEnabled end,
	function() state.webhookEnabled = not state.webhookEnabled end
)
makeToggleBtn(
	function() return "Scan All Zones: " .. (if state.allZones then "ON" else "OFF") end,
	function() return state.allZones end,
	function() state.allZones = not state.allZones end
)
makeToggleBtn(
	function() return "Pause On Night: " .. (if state.pauseHopOnNight then "ON" else "OFF") end,
	function() return state.pauseHopOnNight end,
	function() state.pauseHopOnNight = not state.pauseHopOnNight end
)

local startBtn = makeToggleBtn(
	function() return if state.running then "STOP WORKER" else "START WORKER" end,
	function() return state.running end,
	function()
		state.running = not state.running
		if not state.running then
			teleportQueued = false
			if type(fnClearQueueTeleport) == "function" then
				pcall(fnClearQueueTeleport)
			end
		end
		state.statusText = if state.running then "Worker running..." else "Worker stopped"
	end
)

local function makeActionBtn(text: string, color: Color3, onClick: () -> ())
	local b = Instance.new("TextButton")
	b.LayoutOrder = nextOrder()
	b.Size = UDim2.new(1, -4, 0, 26)
	b.BackgroundColor3 = color
	b.Text = text
	b.TextSize = 11
	b.Font = Enum.Font.GothamBold
	b.TextColor3 = Color3.new(1, 1, 1)
	b.Parent = scroll
	Instance.new("UICorner", b).CornerRadius = UDim.new(0, 5)
	b.MouseButton1Click:Connect(onClick)
end

makeActionBtn("Scan & Publish Now", Color3.fromRGB(59, 130, 246), function()
	task.spawn(scanAndPublish, true)
end)
makeActionBtn("Hop Next Server", Color3.fromRGB(168, 85, 247), function()
	task.spawn(hopToNextServer, "Manual")
end)
makeActionBtn("Copy JobId", Color3.fromRGB(55, 65, 81), function()
	if type(fnSetClipboard) == "function" then
		pcall(fnSetClipboard, game.JobId)
		state.statusText = "Copied JobId"
	end
end)
makeActionBtn("Clear Visited Blacklist", Color3.fromRGB(127, 29, 29), function()
	table.clear(visitedMap)
	state.hopsCount = 0
	writeJsonFile(VISITED_PATH, {})
	saveConfig()
	state.statusText = "Cleared visited blacklist"
end)

local function updateUI()
	local resumeTxt = if not state.autoResume
		then "OFF"
		elseif type(fnQueueTeleport) == "function" then "READY"
		else "NO_QOT"
	statusLbl.Text = (" %s\n Sent: %d | Failed: %d | Hops: %d | Visited: %d | Resume: %s | Push: %s"):format(
		state.statusText,
		state.sentCount,
		state.failedCount,
		state.hopsCount,
		getVisitedCount(),
		resumeTxt,
		state.lastPushStatus
	)
	resultLbl.Text = " " .. state.lastResultText
	startBtn.Text = if state.running then "STOP WORKER" else "START WORKER"
	startBtn.BackgroundColor3 = if state.running then Color3.fromRGB(220, 38, 38) else Color3.fromRGB(46, 139, 87)
end

local function cleanupAll(isReload: boolean?)
	_G.__HexaMutationWorkerToken = {}
	teleportQueued = false
	if isReload ~= true then
		state.running = false
		if type(fnClearQueueTeleport) == "function" then
			pcall(fnClearQueueTeleport)
		end
		saveConfig()
		unregisterWorker()
	end
	if onTpConn and onTpConn.Connected then
		pcall(function() onTpConn:Disconnect() end)
	end
	if tpFailConn and tpFailConn.Connected then
		pcall(function() tpFailConn:Disconnect() end)
	end
	if inputChangedConn and inputChangedConn.Connected then
		pcall(function() inputChangedConn:Disconnect() end)
	end
	if screenGui and screenGui.Parent then
		screenGui:Destroy()
	end
	if _G.__HexaMutationWorkerAPI == WorkerAPI then
		_G.__HexaMutationWorkerAPI = nil
	end
end
_G.__HexaMutationWorkerCleanup = cleanupAll
closeBtn.MouseButton1Click:Connect(function()
	cleanupAll(false)
end)

-- Worker heartbeat loop
syncWorkerRegistry()
task.spawn(function()
	while isRunning() do
		pcall(syncWorkerRegistry)
		task.wait(3)
	end
end)

-- UI refresh loop
task.spawn(function()
	while isRunning() do
		pcall(updateUI)
		task.wait(0.5)
	end
end)

-- Main Worker loop
task.spawn(function()
	task.wait(0.8)
	while isRunning() do
		if state.running and not state.hopping and not state.scanning then
			local collided, otherName = checkWorkerCollision()
			if collided and state.autoHop then
				state.statusText = ("Collision with worker %s — hopping"):format(tostring(otherName))
				task.wait(0.4)
				if isRunning() and state.running then
					hopToNextServer("WorkerSplit")
				end
			else
				local curtainClosedNow = treesInst ~= nil and treesInst:GetAttribute("CurtainClosed") == true
				if curtainClosedNow then
					local openAtStr = tostring(treesInst:GetAttribute("CurtainOpenAt") or "")
					local cycleKey = game.JobId .. "|" .. (if openAtStr ~= "" then openAtStr else tostring(math.floor(w:GetServerTimeNow() / 120)))
					if cycleKey ~= lastNightAckCycleKey then
						lastNightAckCycleKey = cycleKey
						ackServerNightReset(game.JobId)
					end
				end
				local isNight, _, _, nightLabel = getNightInfo()
				if state.pauseHopOnNight and isNight then
					state.statusText = "Night Pause: " .. nightLabel
					task.wait(0.8)
				else
					local signals = scanAndPublish(false)
					if #signals > 0 then
						if state.autoHop then
							task.wait(state.foundDelaySec)
							if isRunning() and state.running then
								hopToNextServer("Published")
							end
						else
							task.wait(4.0)
						end
					elseif state.autoHop then
						task.wait(state.hopDelaySec)
						if isRunning() and state.running then
							local nightNow = getNightInfo()
							if not (state.pauseHopOnNight and nightNow) then
								hopToNextServer("NoMatch")
							end
						end
					else
						task.wait(4.0)
					end
				end
			end
		else
			task.wait(0.6)
		end
	end
end)

updateUI()
print("[HexaHub] Mutation Worker loaded (Schema A).")
