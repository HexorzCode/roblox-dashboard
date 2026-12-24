import fs from 'fs';
import os from 'os';
import path from 'path';
import { getKeyRecord, normalizeKey, sha256Hex } from '@/lib/key-store';
import { ensurePg, isPostgresConfigured, parseJsonRow } from '@/lib/postgres';
import {
  getStorageMode,
  isRedisConfigured,
  parseHashAll,
  redisCommand,
  redisPipeline,
} from '@/lib/redis';
import type {
  AccountBackpack,
  AccountRecord,
  BackpackEggItem,
  BackpackEquipmentItem,
  BackpackFruitItem,
  BackpackPetItem,
  DashboardSnapshot,
  FruitInventoryEntry,
  FruitInventorySummary,
  HistorySample,
  MarketAccountSummary,
  MarketAction,
  MarketTransactionRecord,
  RecentLootItem,
  StatEntry,
  TradeFruitItem,
  TradeRecord,
} from '@/types/dashboard';

export { getStorageMode };

export const MAX_BODY_BYTES = 128 * 1024;
export const MAX_HISTORY = 60;
export const MAX_TRADES = 200;
export const MAX_MARKET_TX = 300;
export const MAX_MUTATION_ENTRIES = 64;
export const MAX_FRUIT_NAMES_PER_MUTATION = 24;
export const HISTORY_MIN_INTERVAL_MS = 10000;
export const OFFLINE_MS = 30000;

const DATA_FILE = path.join(process.cwd(), 'data.json');
const LUA_FILE = path.join(process.cwd(), 'roblox-headless-dashboard.lua');
const REDIS_ACCOUNTS_KEY = 'afk:accounts';
const REDIS_TRADES_KEY = 'afk:trades';
const REDIS_MARKET_KEY = 'afk:market_tx';

interface StoreData {
  accounts: Record<string, AccountRecord>;
  trades: TradeRecord[];
  marketTransactions: MarketTransactionRecord[];
}

type SseSubscriber = (chunk: string) => void;

interface GlobalAfkState {
  store: StoreData;
  sseClients: Set<SseSubscriber>;
  saveTimer: ReturnType<typeof setTimeout> | null;
  keepaliveStarted: boolean;
  warnedReadOnly: boolean;
}

declare global {
  var __afkDashboardState: GlobalAfkState | undefined;
}

function loadStoreLocal(): StoreData {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf8');
      const parsed = JSON.parse(raw) as {
        accounts?: Record<string, AccountRecord>;
        trades?: TradeRecord[];
        marketTransactions?: MarketTransactionRecord[];
      } | null;
      if (parsed && typeof parsed.accounts === 'object' && parsed.accounts !== null) {
        return {
          accounts: parsed.accounts,
          trades: Array.isArray(parsed.trades) ? parsed.trades.slice(0, MAX_TRADES) : [],
          marketTransactions: Array.isArray(parsed.marketTransactions)
            ? parsed.marketTransactions.slice(0, MAX_MARKET_TX)
            : [],
        };
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[store] Gagal membaca data.json, mulai dari kosong:', msg);
  }
  return { accounts: {}, trades: [], marketTransactions: [] };
}

function getGlobalState(): GlobalAfkState {
  if (!globalThis.__afkDashboardState) {
    globalThis.__afkDashboardState = {
      store: loadStoreLocal(),
      sseClients: new Set<SseSubscriber>(),
      saveTimer: null,
      keepaliveStarted: false,
      warnedReadOnly: false,
    };
  }

  const state = globalThis.__afkDashboardState;
  if (!state.keepaliveStarted && getStorageMode() === 'local') {
    state.keepaliveStarted = true;
    const timer = setInterval(() => {
      for (const client of state.sseClients) {
        try {
          client(': ping\n\n');
        } catch {
          state.sseClients.delete(client);
        }
      }
    }, 15000);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  return state;
}

function scheduleSaveLocal(): void {
  const state = getGlobalState();
  if (process.env.VERCEL && getStorageMode() === 'local') {
    if (!state.warnedReadOnly) {
      state.warnedReadOnly = true;
      console.warn(
        '[store] Berjalan di Vercel tanpa DATABASE_URL atau UPSTASH_REDIS_REST_URL/TOKEN. Data hanya disimpan di memori sementara.'
      );
    }
    return;
  }
  if (state.saveTimer) return;
  state.saveTimer = setTimeout(() => {
    state.saveTimer = null;
    try {
      fs.writeFileSync(DATA_FILE, JSON.stringify(state.store, null, 2), 'utf8');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[store] Gagal menulis data.json:', msg);
    }
  }, 400);
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function normalizeMutationLabel(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'Normal';
  if (trimmed.toLowerCase() === 'normal') return 'Normal';
  return trimmed;
}

function isNormalMutation(mutation: string): boolean {
  return !mutation || mutation.trim().toLowerCase() === 'normal';
}

export function normalizeFruitInventory(
  raw: unknown,
  now: number
): FruitInventorySummary | null {
  if (!raw || typeof raw !== 'object') return null;

  const entryMap = new Map<
    string,
    { mutation: string; count: number; giantCount: number; fruits: Map<string, number> }
  >();

  const ensureEntry = (mutRaw: string) => {
    const mutation = normalizeMutationLabel(mutRaw);
    const key = mutation.toLowerCase();
    let cur = entryMap.get(key);
    if (!cur) {
      cur = { mutation, count: 0, giantCount: 0, fruits: new Map() };
      entryMap.set(key, cur);
    }
    return cur;
  };

  let explicitTotal: number | null = null;
  let explicitMutated: number | null = null;
  let explicitGiant: number | null = null;

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const mut = String(rec.mutation ?? rec.Mutation ?? 'Normal');
        const name = String(rec.name ?? rec.Fruit ?? rec.fruit ?? 'Fruit').trim() || 'Fruit';
        const giantNum = toFiniteNumber(rec.giant ?? rec.Giant) ?? 0;
        const countNum = Math.max(1, Math.floor(toFiniteNumber(rec.count ?? rec.qty) ?? 1));
        const entry = ensureEntry(mut);
        entry.count += countNum;
        if (giantNum >= 100) {
          entry.giantCount += countNum;
        }
        entry.fruits.set(name, (entry.fruits.get(name) || 0) + countNum);
      } else if (typeof item === 'string' && item.trim() !== '') {
        const entry = ensureEntry('Normal');
        entry.count += 1;
        const name = item.trim();
        entry.fruits.set(name, (entry.fruits.get(name) || 0) + 1);
      }
    }
  } else {
    const obj = raw as Record<string, unknown>;
    const hasStructuredKeys =
      'byMutation' in obj ||
      'entries' in obj ||
      'items' in obj ||
      'total' in obj ||
      'mutatedTotal' in obj ||
      'giantTotal' in obj;

    if (hasStructuredKeys) {
      explicitTotal = toFiniteNumber(obj.total);
      explicitMutated = toFiniteNumber(obj.mutatedTotal);
      explicitGiant = toFiniteNumber(obj.giantTotal);

      if (Array.isArray(obj.entries)) {
        for (const item of obj.entries) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          const mut = String(rec.mutation ?? rec.Mutation ?? 'Normal');
          const cnt = Math.max(0, Math.floor(toFiniteNumber(rec.count ?? rec.qty) ?? 0));
          const giantCnt = Math.max(0, Math.floor(toFiniteNumber(rec.giantCount ?? rec.giant) ?? 0));
          if (cnt <= 0) continue;
          const entry = ensureEntry(mut);
          entry.count += cnt;
          entry.giantCount += Math.min(cnt, giantCnt);
          if (rec.fruits && typeof rec.fruits === 'object' && !Array.isArray(rec.fruits)) {
            for (const [fName, fCntRaw] of Object.entries(rec.fruits as Record<string, unknown>)) {
              const fCnt = Math.max(0, Math.floor(toFiniteNumber(fCntRaw) ?? 0));
              if (fCnt > 0) {
                const cleanName = fName.trim() || 'Fruit';
                entry.fruits.set(cleanName, (entry.fruits.get(cleanName) || 0) + fCnt);
              }
            }
          }
        }
      }

      if (obj.byMutation && typeof obj.byMutation === 'object' && !Array.isArray(obj.byMutation)) {
        for (const [mut, cntRaw] of Object.entries(obj.byMutation as Record<string, unknown>)) {
          const cnt = Math.max(0, Math.floor(toFiniteNumber(cntRaw) ?? 0));
          if (cnt <= 0) continue;
          const key = normalizeMutationLabel(mut).toLowerCase();
          if (entryMap.has(key)) continue;
          const entry = ensureEntry(mut);
          entry.count = cnt;
        }
      }

      if (entryMap.size === 0 && Array.isArray(obj.items)) {
        return normalizeFruitInventory(obj.items, now);
      }
    } else {
      // Plain map format: { "Void": 5, "Astral": 2, "Normal": 10 }
      for (const [mut, cntRaw] of Object.entries(obj)) {
        const cnt = Math.max(0, Math.floor(toFiniteNumber(cntRaw) ?? 0));
        if (cnt <= 0) continue;
        const entry = ensureEntry(mut);
        entry.count += cnt;
      }
    }
  }

  const entries: FruitInventoryEntry[] = Array.from(entryMap.values())
    .filter((e) => e.count > 0)
    .sort((a, b) => {
      const aNorm = isNormalMutation(a.mutation) ? 1 : 0;
      const bNorm = isNormalMutation(b.mutation) ? 1 : 0;
      if (aNorm !== bNorm) return aNorm - bNorm;
      if (b.count !== a.count) return b.count - a.count;
      return a.mutation.localeCompare(b.mutation);
    })
    .slice(0, MAX_MUTATION_ENTRIES)
    .map((e) => {
      let fruits: Record<string, number> | undefined;
      if (e.fruits.size > 0) {
        const sortedFruits = Array.from(e.fruits.entries())
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .slice(0, MAX_FRUIT_NAMES_PER_MUTATION);
        fruits = {};
        for (const [fName, fCnt] of sortedFruits) {
          fruits[fName] = fCnt;
        }
      }
      return {
        mutation: e.mutation,
        count: e.count,
        giantCount: e.giantCount,
        ...(fruits ? { fruits } : {}),
      };
    });

  const byMutation: Record<string, number> = {};
  let computedTotal = 0;
  let computedMutated = 0;
  let computedGiant = 0;

  for (const e of entries) {
    byMutation[e.mutation] = e.count;
    computedTotal += e.count;
    if (!isNormalMutation(e.mutation)) {
      computedMutated += e.count;
    }
    computedGiant += e.giantCount;
  }

  return {
    total: explicitTotal !== null ? Math.max(computedTotal, Math.floor(explicitTotal)) : computedTotal,
    mutatedTotal:
      explicitMutated !== null
        ? Math.max(computedMutated, Math.floor(explicitMutated))
        : computedMutated,
    giantTotal:
      explicitGiant !== null ? Math.max(computedGiant, Math.floor(explicitGiant)) : computedGiant,
    byMutation,
    entries,
    updatedAt: now,
  };
}

const MAX_BACKPACK_ITEMS_PER_CAT = 120;
const MAX_RECENT_LOOT = 25;

function cleanStr(val: unknown, fallback: string, maxLen = 64): string {
  const s = typeof val === 'string' || typeof val === 'number' ? String(val).trim() : '';
  return s ? s.slice(0, maxLen) : fallback;
}

function deriveFruitsFromSummary(summary: FruitInventorySummary | null): BackpackFruitItem[] {
  if (!summary) return [];
  const out: BackpackFruitItem[] = [];
  for (const entry of summary.entries) {
    if (entry.fruits && Object.keys(entry.fruits).length > 0) {
      for (const [fruitName, count] of Object.entries(entry.fruits)) {
        if (count <= 0) continue;
        const cleanName = cleanStr(fruitName, 'Fruit', 64);
        out.push({
          id: `fr-${cleanName.toLowerCase()}-${entry.mutation.toLowerCase()}`,
          name: cleanName,
          mutation: entry.mutation,
          sizePercent: entry.giantCount > 0 ? 100 : 0,
          count,
        });
      }
    } else if (entry.count > 0) {
      out.push({
        id: `fr-${entry.mutation.toLowerCase()}`,
        name: `${entry.mutation} Fruit`,
        mutation: entry.mutation,
        sizePercent: entry.giantCount > 0 ? 100 : 0,
        count: entry.count,
      });
    }
  }
  return out.slice(0, MAX_BACKPACK_ITEMS_PER_CAT);
}

export function normalizeAccountBackpack(
  raw: unknown,
  fruitSummary: FruitInventorySummary | null,
  now: number
): AccountBackpack | null {
  if ((!raw || typeof raw !== 'object' || Array.isArray(raw)) && !fruitSummary) {
    return null;
  }
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const hasExplicitLists =
    Array.isArray(obj.pets) ||
    Array.isArray(obj.eggs) ||
    Array.isArray(obj.fruits) ||
    Array.isArray(obj.equipment);

  if (!hasExplicitLists && !fruitSummary) return null;

  const petsMap = new Map<string, BackpackPetItem>();
  if (Array.isArray(obj.pets)) {
    for (const item of obj.pets) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const name = cleanStr(r.name ?? r.petName ?? r.Name, 'Pet');
      const rarity = cleanStr(r.rarity ?? r.Rarity, 'Common', 32);
      const mutation = normalizeMutationLabel(cleanStr(r.mutation ?? r.Mutation, 'Normal', 40));
      const level = Math.max(1, Math.floor(toFiniteNumber(r.level ?? r.Level) ?? 1));
      const count = Math.max(1, Math.floor(toFiniteNumber(r.count ?? r.qty ?? r.amount) ?? 1));
      const key = `${name.toLowerCase()}|${rarity.toLowerCase()}|${mutation.toLowerCase()}|${level}`;
      const existing = petsMap.get(key);
      if (existing) {
        existing.count += count;
      } else {
        petsMap.set(key, {
          id: cleanStr(r.id, `pet-${sha256Hex(key).slice(0, 10)}`, 48),
          name,
          rarity,
          mutation,
          level,
          count,
        });
      }
    }
  }

  const eggsMap = new Map<string, BackpackEggItem>();
  if (Array.isArray(obj.eggs)) {
    for (const item of obj.eggs) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const name = cleanStr(r.name ?? r.eggName ?? r.Name, 'Egg');
      const rarity = cleanStr(r.rarity ?? r.Rarity ?? r.tier, 'Basic', 32);
      const count = Math.max(1, Math.floor(toFiniteNumber(r.count ?? r.qty ?? r.amount) ?? 1));
      const key = `${name.toLowerCase()}|${rarity.toLowerCase()}`;
      const existing = eggsMap.get(key);
      if (existing) {
        existing.count += count;
      } else {
        eggsMap.set(key, {
          id: cleanStr(r.id, `egg-${sha256Hex(key).slice(0, 10)}`, 48),
          name,
          rarity,
          count,
        });
      }
    }
  }

  const fruitsMap = new Map<string, BackpackFruitItem>();
  if (Array.isArray(obj.fruits)) {
    for (const item of obj.fruits) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const name = cleanStr(r.name ?? r.fruit ?? r.Fruit ?? r.Name, 'Fruit');
      const mutation = normalizeMutationLabel(cleanStr(r.mutation ?? r.Mutation, 'Normal', 40));
      const sizePercent = Math.max(
        0,
        Math.round(toFiniteNumber(r.sizePercent ?? r.giant ?? r.Giant) ?? 0)
      );
      const count = Math.max(1, Math.floor(toFiniteNumber(r.count ?? r.qty ?? r.amount) ?? 1));
      const key = `${name.toLowerCase()}|${mutation.toLowerCase()}|${sizePercent}`;
      const existing = fruitsMap.get(key);
      if (existing) {
        existing.count += count;
      } else {
        fruitsMap.set(key, {
          id: cleanStr(r.id, `fr-${sha256Hex(key).slice(0, 10)}`, 48),
          name,
          mutation,
          sizePercent,
          count,
        });
      }
    }
  }

  const equipMap = new Map<string, BackpackEquipmentItem>();
  if (Array.isArray(obj.equipment)) {
    for (const item of obj.equipment) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const name = cleanStr(r.name ?? r.Name, 'Equipment');
      const slot = cleanStr(r.slot ?? r.Slot ?? r.type, 'Gear', 32);
      const tier = cleanStr(r.tier ?? r.Tier ?? r.rarity, 'Tier I', 32);
      const bonus = cleanStr(r.bonus ?? r.Bonus ?? r.stat, '-', 64);
      const count = Math.max(1, Math.floor(toFiniteNumber(r.count ?? r.qty ?? r.amount) ?? 1));
      const key = `${name.toLowerCase()}|${slot.toLowerCase()}|${tier.toLowerCase()}`;
      const existing = equipMap.get(key);
      if (existing) {
        existing.count += count;
      } else {
        equipMap.set(key, {
          id: cleanStr(r.id, `eq-${sha256Hex(key).slice(0, 10)}`, 48),
          name,
          slot,
          tier,
          bonus,
          count,
        });
      }
    }
  }

  const fruits =
    fruitsMap.size > 0
      ? Array.from(fruitsMap.values()).slice(0, MAX_BACKPACK_ITEMS_PER_CAT)
      : deriveFruitsFromSummary(fruitSummary);

  return {
    pets: Array.from(petsMap.values()).slice(0, MAX_BACKPACK_ITEMS_PER_CAT),
    eggs: Array.from(eggsMap.values()).slice(0, MAX_BACKPACK_ITEMS_PER_CAT),
    fruits,
    equipment: Array.from(equipMap.values()).slice(0, MAX_BACKPACK_ITEMS_PER_CAT),
    updatedAt: now,
  };
}

function normalizeRecentLootList(raw: unknown, now: number): RecentLootItem[] | null {
  if (!Array.isArray(raw)) return null;
  const out: RecentLootItem[] = [];
  for (let i = 0; i < raw.length && out.length < MAX_RECENT_LOOT; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const catRaw = String(r.category ?? 'fruits').toLowerCase();
    const category: RecentLootItem['category'] =
      catRaw === 'pets' || catRaw === 'eggs' || catRaw === 'equipment' ? catRaw : 'fruits';
    const itemName = cleanStr(r.itemName ?? r.name, 'Item');
    const detail = cleanStr(r.detail, '-', 80);
    const quantity = Math.max(1, Math.floor(toFiniteNumber(r.quantity ?? r.qty ?? r.count) ?? 1));
    const tsRaw = toFiniteNumber(r.obtainedAt ?? r.ts);
    const obtainedAt = tsRaw !== null ? (tsRaw < 1e12 ? tsRaw * 1000 : tsRaw) : now;
    out.push({
      id: cleanStr(r.id, `loot-${obtainedAt}-${i}`, 64),
      category,
      itemName,
      detail,
      quantity,
      obtainedAt,
    });
  }
  return out;
}

function diffBackpackLoot(
  prev: AccountBackpack | undefined,
  next: AccountBackpack | undefined,
  now: number
): RecentLootItem[] {
  if (!prev || !next) return [];
  const gained: RecentLootItem[] = [];

  const prevPetCounts = new Map(prev.pets.map((p) => [`${p.name}|${p.mutation}|${p.level}`, p.count]));
  for (const p of next.pets) {
    const oldCount = prevPetCounts.get(`${p.name}|${p.mutation}|${p.level}`) || 0;
    if (p.count > oldCount) {
      gained.push({
        id: `loot-pet-${now}-${gained.length}`,
        category: 'pets',
        itemName: p.name,
        detail: `${p.rarity} • ${p.mutation} Lv.${p.level}`,
        quantity: p.count - oldCount,
        obtainedAt: now,
      });
    }
  }

  const prevEggCounts = new Map(prev.eggs.map((e) => [`${e.name}|${e.rarity}`, e.count]));
  for (const e of next.eggs) {
    const oldCount = prevEggCounts.get(`${e.name}|${e.rarity}`) || 0;
    if (e.count > oldCount) {
      gained.push({
        id: `loot-egg-${now}-${gained.length}`,
        category: 'eggs',
        itemName: e.name,
        detail: `${e.rarity} Tier`,
        quantity: e.count - oldCount,
        obtainedAt: now,
      });
    }
  }

  const prevFruitCounts = new Map(
    prev.fruits.map((f) => [`${f.name}|${f.mutation}|${f.sizePercent}`, f.count])
  );
  for (const f of next.fruits) {
    const oldCount = prevFruitCounts.get(`${f.name}|${f.mutation}|${f.sizePercent}`) || 0;
    if (f.count > oldCount) {
      gained.push({
        id: `loot-fruit-${now}-${gained.length}`,
        category: 'fruits',
        itemName: f.name,
        detail: f.sizePercent >= 100 ? `${f.mutation} • Giant ${f.sizePercent}%` : f.mutation,
        quantity: f.count - oldCount,
        obtainedAt: now,
      });
    }
  }

  const prevEquipCounts = new Map(
    prev.equipment.map((eq) => [`${eq.name}|${eq.slot}|${eq.tier}`, eq.count])
  );
  for (const eq of next.equipment) {
    const oldCount = prevEquipCounts.get(`${eq.name}|${eq.slot}|${eq.tier}`) || 0;
    if (eq.count > oldCount) {
      gained.push({
        id: `loot-eq-${now}-${gained.length}`,
        category: 'equipment',
        itemName: eq.name,
        detail: `${eq.slot} • ${eq.tier}`,
        quantity: eq.count - oldCount,
        obtainedAt: now,
      });
    }
  }

  return gained.slice(0, MAX_RECENT_LOOT);
}

export function getLanAddresses(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const entries of Object.values(nets)) {
    if (!Array.isArray(entries)) continue;
    for (const net of entries) {
      const fam = net.family as string | number;
      const isV4 = fam === 'IPv4' || fam === 4;
      if (isV4 && !net.internal && !net.address.startsWith('169.254.')) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

async function readAccountsRedis(): Promise<Record<string, AccountRecord>> {
  const raw = await redisCommand<unknown>(['HGETALL', REDIS_ACCOUNTS_KEY]);
  const map = parseHashAll(raw);
  const accounts: Record<string, AccountRecord> = {};
  for (const [id, jsonStr] of Object.entries(map)) {
    try {
      const parsed = JSON.parse(jsonStr) as AccountRecord;
      if (parsed && typeof parsed === 'object') {
        accounts[id] = parsed;
      }
    } catch {
      // skip corrupt record
    }
  }
  return accounts;
}

async function readTradesRedis(limit = MAX_TRADES): Promise<TradeRecord[]> {
  const raw = await redisCommand<string[] | null>(['LRANGE', REDIS_TRADES_KEY, 0, Math.max(0, limit - 1)]);
  if (!Array.isArray(raw)) return [];
  const trades: TradeRecord[] = [];
  for (const item of raw) {
    try {
      const parsed = typeof item === 'string' ? (JSON.parse(item) as TradeRecord) : (item as TradeRecord);
      if (parsed && typeof parsed === 'object') {
        trades.push(parsed);
      }
    } catch {
      // skip corrupt record
    }
  }
  return trades;
}

async function readMarketTransactionsRedis(
  limit = MAX_MARKET_TX
): Promise<MarketTransactionRecord[]> {
  const raw = await redisCommand<string[] | null>([
    'LRANGE',
    REDIS_MARKET_KEY,
    0,
    Math.max(0, limit - 1),
  ]);
  if (!Array.isArray(raw)) return [];
  const items: MarketTransactionRecord[] = [];
  for (const item of raw) {
    try {
      const parsed =
        typeof item === 'string'
          ? (JSON.parse(item) as MarketTransactionRecord)
          : (item as MarketTransactionRecord);
      if (parsed && typeof parsed === 'object') {
        items.push(parsed);
      }
    } catch {
      // skip corrupt record
    }
  }
  return items;
}

function getSnapshotLocal(): DashboardSnapshot {
  const { store } = getGlobalState();
  return {
    serverTime: Date.now(),
    accounts: Object.values(store.accounts),
    trades: Array.isArray(store.trades) ? store.trades : [],
    marketTransactions: Array.isArray(store.marketTransactions) ? store.marketTransactions : [],
    storageMode: 'local',
  };
}

async function readAccountsPg(): Promise<AccountRecord[]> {
  const sql = await ensurePg();
  const rows = (await sql.query('SELECT data FROM afk_accounts')) as Array<{ data: unknown }>;
  const out: AccountRecord[] = [];
  for (const row of rows) {
    const parsed = parseJsonRow<AccountRecord>(row.data);
    if (parsed) out.push(parsed);
  }
  return out;
}

async function readTradesPg(limit = MAX_TRADES): Promise<TradeRecord[]> {
  const sql = await ensurePg();
  const rows = (await sql.query(
    'SELECT data FROM afk_trades ORDER BY ts DESC LIMIT $1',
    [Math.max(1, limit)]
  )) as Array<{ data: unknown }>;
  const out: TradeRecord[] = [];
  for (const row of rows) {
    const parsed = parseJsonRow<TradeRecord>(row.data);
    if (parsed) out.push(parsed);
  }
  return out;
}

async function readMarketTransactionsPg(
  limit = MAX_MARKET_TX
): Promise<MarketTransactionRecord[]> {
  const sql = await ensurePg();
  const rows = (await sql.query(
    'SELECT data FROM afk_market_tx ORDER BY ts DESC LIMIT $1',
    [Math.max(1, limit)]
  )) as Array<{ data: unknown }>;
  const out: MarketTransactionRecord[] = [];
  for (const row of rows) {
    const parsed = parseJsonRow<MarketTransactionRecord>(row.data);
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function getSnapshot(): Promise<DashboardSnapshot> {
  if (isPostgresConfigured()) {
    const [accounts, trades, marketTransactions] = await Promise.all([
      readAccountsPg(),
      readTradesPg(MAX_TRADES),
      readMarketTransactionsPg(MAX_MARKET_TX),
    ]);
    return {
      serverTime: Date.now(),
      accounts,
      trades,
      marketTransactions,
      storageMode: 'postgres',
    };
  }
  if (isRedisConfigured()) {
    const [accountsMap, trades, marketTransactions] = await Promise.all([
      readAccountsRedis(),
      readTradesRedis(MAX_TRADES),
      readMarketTransactionsRedis(MAX_MARKET_TX),
    ]);
    return {
      serverTime: Date.now(),
      accounts: Object.values(accountsMap),
      trades,
      marketTransactions,
      storageMode: 'redis',
    };
  }
  return getSnapshotLocal();
}

export function subscribeSse(fn: SseSubscriber): () => void {
  const { sseClients } = getGlobalState();
  sseClients.add(fn);
  return () => {
    sseClients.delete(fn);
  };
}

export function broadcastUpdate(): void {
  if (getStorageMode() !== 'local') return;
  const { sseClients } = getGlobalState();
  if (sseClients.size === 0) return;
  const data = `event: update\ndata: ${JSON.stringify(getSnapshotLocal())}\n\n`;
  for (const client of sseClients) {
    try {
      client(data);
    } catch {
      sseClients.delete(client);
    }
  }
}

function normalizeTradeFruits(rawFruits: unknown): TradeFruitItem[] {
  if (!Array.isArray(rawFruits)) return [];
  const list: TradeFruitItem[] = [];
  for (const item of rawFruits) {
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const name = String(rec.name ?? rec.Fruit ?? rec.fruit ?? 'Fruit').trim() || 'Fruit';
      const mutation = String(rec.mutation ?? rec.Mutation ?? 'Normal').trim() || 'Normal';
      const giantNum = toFiniteNumber(rec.giant ?? rec.Giant);
      list.push({
        name,
        mutation,
        giant: giantNum !== null && giantNum > 0 ? Math.floor(giantNum) : 0,
      });
    } else if (typeof item === 'string' && item.trim() !== '') {
      list.push({ name: item.trim(), mutation: 'Normal', giant: 0 });
    }
  }
  return list;
}

function buildTradeEntry(
  existingTrades: TradeRecord[],
  account: { id: string; username: string; displayName: string },
  rawTrade: Record<string, unknown>,
  now: number
): TradeRecord | null {
  const directionRaw = String(rawTrade.direction || '').toLowerCase();
  const direction: 'received' | 'sent' = directionRaw === 'sent' ? 'sent' : 'received';
  const source = String(
    rawTrade.source || (direction === 'received' ? 'save_store' : 'farm_autosave')
  );

  const partnerUsername =
    String(rawTrade.partnerUsername ?? rawTrade.partner ?? rawTrade.storage ?? 'Unknown').trim() ||
    'Unknown';
  const partnerDisplayName =
    rawTrade.partnerDisplayName != null ? String(rawTrade.partnerDisplayName) : undefined;
  const partnerUserId =
    rawTrade.partnerUserId != null &&
    (typeof rawTrade.partnerUserId === 'number' || typeof rawTrade.partnerUserId === 'string')
      ? rawTrade.partnerUserId
      : null;

  const points = Math.max(0, Math.floor(toFiniteNumber(rawTrade.points) ?? 0));
  const chocolate = Math.max(0, Math.floor(toFiniteNumber(rawTrade.chocolate) ?? 0));
  const fruits = normalizeTradeFruits(rawTrade.fruits);
  const fruitCount = Math.max(
    fruits.length,
    Math.floor(toFiniteNumber(rawTrade.fruitCount) ?? fruits.length)
  );
  const computedMut = fruits.filter(
    (f) => f.mutation && f.mutation.toLowerCase() !== 'normal'
  ).length;
  const computedGiant = fruits.filter((f) => f.giant >= 100).length;
  const mutatedCount = Math.max(
    computedMut,
    Math.floor(toFiniteNumber(rawTrade.mutatedCount) ?? computedMut)
  );
  const giantCount = Math.max(
    computedGiant,
    Math.floor(toFiniteNumber(rawTrade.giantCount) ?? computedGiant)
  );
  const batchCount = toFiniteNumber(rawTrade.batchCount) ?? undefined;
  const summary = rawTrade.summary != null ? String(rawTrade.summary) : undefined;

  if (points <= 0 && chocolate <= 0 && fruitCount <= 0) {
    return null;
  }

  const txKey = rawTrade.txKey != null ? String(rawTrade.txKey).trim() : '';
  const tsRaw = toFiniteNumber(rawTrade.timestamp);
  const timestamp = tsRaw !== null ? (tsRaw < 1e12 ? tsRaw * 1000 : tsRaw) : now;

  const dup = existingTrades.find((t) => {
    if (txKey && t.txKey && t.txKey === txKey) return true;
    return (
      t.accountId === account.id &&
      t.direction === direction &&
      t.partnerUsername.toLowerCase() === partnerUsername.toLowerCase() &&
      t.points === points &&
      t.chocolate === chocolate &&
      t.fruitCount === fruitCount &&
      Math.abs(t.timestamp - timestamp) < 5000
    );
  });
  if (dup) {
    return null;
  }

  return {
    id: `${timestamp}-${Math.random().toString(36).slice(2, 8)}`,
    txKey: txKey || undefined,
    timestamp,
    source,
    direction,
    accountId: account.id,
    accountUsername: account.username,
    accountDisplayName: account.displayName,
    partnerUsername,
    partnerDisplayName,
    partnerUserId,
    points,
    chocolate,
    fruitCount,
    mutatedCount,
    giantCount,
    fruits,
    batchCount,
    summary,
  };
}

const VALID_MARKET_ACTIONS = new Set<MarketAction>([
  'listed',
  'sold',
  'collected',
  'reprice',
  'hidden_cancel',
  'timeout',
  'cancelled',
  'bought',
]);

function normalizeMarketAction(raw: unknown): MarketAction {
  const key = String(raw ?? 'listed')
    .trim()
    .toLowerCase();
  if (VALID_MARKET_ACTIONS.has(key as MarketAction)) {
    return key as MarketAction;
  }
  if (key === 'list' || key === 'sell') return 'listed';
  if (key === 'collect' || key === 'claim') return 'collected';
  if (key === 'cancel' || key === 'returned') return 'cancelled';
  if (key === 'hidden' || key === 'undercut') return 'hidden_cancel';
  if (key === 'unsold_timeout' || key === 'expired') return 'timeout';
  if (key === 'buy') return 'bought';
  return 'listed';
}

function normalizeMarketSummary(raw: unknown, now: number): MarketAccountSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const nonNegInt = (v: unknown) => Math.max(0, Math.floor(toFiniteNumber(v) ?? 0));
  return {
    listed: nonNegInt(obj.listed),
    sold: nonNegInt(obj.sold),
    collected: nonNegInt(obj.collected),
    repriced: nonNegInt(obj.repriced ?? obj.reprice),
    hiddenCancelled: nonNegInt(obj.hiddenCancelled ?? obj.hidden_cancelled ?? obj.hiddenCancel),
    timedOut: nonNegInt(obj.timedOut ?? obj.timeout ?? obj.timeouts),
    revenue: nonNegInt(obj.revenue ?? obj.earned ?? obj.soldAmount),
    openListings: nonNegInt(obj.openListings ?? obj.open),
    maxListings: Math.max(0, Math.floor(toFiniteNumber(obj.maxListings ?? obj.max) ?? 10)),
    inboxCount: nonNegInt(obj.inboxCount ?? obj.inbox),
    updatedAt: now,
  };
}

function buildMarketEntries(
  existingItems: MarketTransactionRecord[],
  account: { id: string; username: string; displayName: string },
  rawEvents: Record<string, unknown>[],
  now: number
): MarketTransactionRecord[] {
  if (rawEvents.length === 0) return [];
  const created: MarketTransactionRecord[] = [];
  const pool = [...existingItems];

  for (const ev of rawEvents) {
    const action = normalizeMarketAction(ev.action ?? ev.type ?? ev.what);
    const fruitName =
      String(ev.fruitName ?? ev.name ?? ev.fruit ?? 'Fruit').trim() || 'Fruit';
    const mutation = normalizeMutationLabel(String(ev.mutation ?? 'Normal'));
    const giantNum = toFiniteNumber(ev.giant);
    const giant = giantNum !== null && giantNum > 0 ? Math.floor(giantNum) : 0;
    const currency = String(ev.currency ?? 'Points').trim() || 'Points';
    const price = Math.max(0, Math.floor(toFiniteNumber(ev.price ?? ev.amount) ?? 0));
    const marketLowestRaw = toFiniteNumber(ev.marketLowest ?? ev.lowest);
    const marketLowest =
      marketLowestRaw !== null && marketLowestRaw >= 0 ? Math.floor(marketLowestRaw) : null;
    const aheadRaw = toFiniteNumber(ev.ahead);
    const ahead = aheadRaw !== null && aheadRaw >= 0 ? Math.floor(aheadRaw) : null;
    const listingId =
      ev.listingId != null && String(ev.listingId).trim() !== ''
        ? String(ev.listingId).trim()
        : ev.id != null && String(ev.id).trim() !== ''
          ? String(ev.id).trim()
          : null;
    const note =
      ev.note != null && String(ev.note).trim() !== ''
        ? String(ev.note).trim().slice(0, 180)
        : undefined;
    const txKey = ev.txKey != null ? String(ev.txKey).trim() : '';
    const tsRaw = toFiniteNumber(ev.timestamp);
    const timestamp = tsRaw !== null ? (tsRaw < 1e12 ? tsRaw * 1000 : tsRaw) : now;

    const dup = pool.find((m) => {
      if (txKey && m.txKey && m.txKey === txKey) return true;
      return (
        m.accountId === account.id &&
        m.action === action &&
        m.fruitName.toLowerCase() === fruitName.toLowerCase() &&
        m.mutation.toLowerCase() === mutation.toLowerCase() &&
        m.giant === giant &&
        m.price === price &&
        Math.abs(m.timestamp - timestamp) < 5000
      );
    });
    if (dup) continue;

    const record: MarketTransactionRecord = {
      id: `mkt-${timestamp}-${Math.random().toString(36).slice(2, 8)}`,
      txKey: txKey || undefined,
      timestamp,
      action,
      accountId: account.id,
      accountUsername: account.username,
      accountDisplayName: account.displayName,
      fruitName,
      mutation,
      giant,
      currency,
      price,
      marketLowest,
      ahead,
      listingId,
      note,
    };
    created.push(record);
    pool.unshift(record);
  }

  return created;
}

export async function handleReport(
  body: unknown,
  opts?: { headerKey?: string | null }
): Promise<void> {
  if (!body || typeof body !== 'object') {
    throw new Error('Body harus berupa object JSON');
  }
  const payload = body as Record<string, unknown>;
  const playerObj =
    payload.player && typeof payload.player === 'object'
      ? (payload.player as Record<string, unknown>)
      : null;
  const gameObj =
    payload.game && typeof payload.game === 'object'
      ? (payload.game as Record<string, unknown>)
      : null;

  const rawUserId = payload.userId ?? (playerObj ? playerObj.userId : undefined);
  const rawUsername =
    payload.username ?? (playerObj ? playerObj.name ?? playerObj.username : undefined);
  const rawDisplayName =
    payload.displayName ?? (playerObj ? playerObj.displayName : undefined) ?? rawUsername;

  const keyRaw = rawUserId != null ? rawUserId : rawUsername;
  if (keyRaw == null || String(keyRaw).trim() === '') {
    throw new Error('userId atau username wajib diisi');
  }

  const id = String(keyRaw);
  const now = Date.now();
  const usePg = isPostgresConfigured();
  const useRedis = isRedisConfigured();

  let prev: AccountRecord | undefined;
  let existingTrades: TradeRecord[] = [];
  let existingMarketTx: MarketTransactionRecord[] = [];
  let tradeRaw: Record<string, unknown> | null = null;
  if (payload.tradeEvent && typeof payload.tradeEvent === 'object') {
    tradeRaw = payload.tradeEvent as Record<string, unknown>;
  } else if (
    payload.event === 'auto_save_trade' &&
    payload.trade &&
    typeof payload.trade === 'object'
  ) {
    tradeRaw = payload.trade as Record<string, unknown>;
  } else if (
    payload.event === 'auto_save_trade' &&
    payload.fruit &&
    typeof payload.fruit === 'object'
  ) {
    tradeRaw = payload.fruit as Record<string, unknown>;
  }

  const marketRaws: Record<string, unknown>[] = [];
  if (Array.isArray(payload.marketEvents)) {
    for (const item of payload.marketEvents) {
      if (item && typeof item === 'object') {
        marketRaws.push(item as Record<string, unknown>);
      }
    }
  }
  if (payload.marketEvent && typeof payload.marketEvent === 'object') {
    marketRaws.push(payload.marketEvent as Record<string, unknown>);
  }

  if (usePg) {
    const sql = await ensurePg();
    const [accRows, recentTrades, recentMarket] = await Promise.all([
      sql.query('SELECT data FROM afk_accounts WHERE id = $1 LIMIT 1', [id]),
      tradeRaw ? readTradesPg(40) : Promise.resolve([] as TradeRecord[]),
      marketRaws.length > 0
        ? readMarketTransactionsPg(60)
        : Promise.resolve([] as MarketTransactionRecord[]),
    ]);
    if (accRows.length > 0) {
      prev = parseJsonRow<AccountRecord>(accRows[0]?.data) ?? undefined;
    }
    existingTrades = recentTrades;
    existingMarketTx = recentMarket;
  } else if (useRedis) {
    const [prevRaw, recentTrades, recentMarket] = await Promise.all([
      redisCommand<string | null>(['HGET', REDIS_ACCOUNTS_KEY, id]),
      tradeRaw ? readTradesRedis(40) : Promise.resolve([] as TradeRecord[]),
      marketRaws.length > 0
        ? readMarketTransactionsRedis(60)
        : Promise.resolve([] as MarketTransactionRecord[]),
    ]);
    if (prevRaw) {
      try {
        prev = JSON.parse(prevRaw) as AccountRecord;
      } catch {
        prev = undefined;
      }
    }
    existingTrades = recentTrades;
    existingMarketTx = recentMarket;
  } else {
    const { store } = getGlobalState();
    prev = store.accounts[id];
    existingTrades = Array.isArray(store.trades) ? store.trades : [];
    existingMarketTx = Array.isArray(store.marketTransactions) ? store.marketTransactions : [];
  }

  const prevStats = (prev && prev.stats) || {};
  const rawStatsObj =
    payload.stats && typeof payload.stats === 'object'
      ? (payload.stats as Record<string, unknown>)
      : null;

  let nextStats: Record<string, StatEntry> = prevStats;
  const history = prev && Array.isArray(prev.history) ? prev.history.slice() : [];

  if (rawStatsObj) {
    const incomingStats: Record<string, unknown> = { ...rawStatsObj };
    if (incomingStats.TimePoints === undefined && incomingStats.points !== undefined) {
      incomingStats.TimePoints = incomingStats.points;
    } else if (incomingStats.TimePoints === undefined && incomingStats.pCoin !== undefined) {
      incomingStats.TimePoints = incomingStats.pCoin;
    } else if (incomingStats.TimePoints === undefined && incomingStats.PCoin !== undefined) {
      incomingStats.TimePoints = incomingStats.PCoin;
    } else if (incomingStats.TimePoints === undefined && incomingStats['P Coin'] !== undefined) {
      incomingStats.TimePoints = incomingStats['P Coin'];
    }
    if (incomingStats.Chocolate === undefined && incomingStats.chocolate !== undefined) {
      incomingStats.Chocolate = incomingStats.chocolate;
    }
    if (incomingStats.Cash === undefined && incomingStats.cash !== undefined) {
      incomingStats.Cash = incomingStats.cash;
    } else if (incomingStats.Cash === undefined && incomingStats.Money !== undefined) {
      incomingStats.Cash = incomingStats.Money;
    }
    if (incomingStats.Power === undefined && incomingStats.power !== undefined) {
      incomingStats.Power = incomingStats.power;
    } else if (incomingStats.Power === undefined && incomingStats.Force !== undefined) {
      incomingStats.Power = incomingStats.Force;
    }

    const sessionStart =
      payload.sessionStart && typeof payload.sessionStart === 'object'
        ? (payload.sessionStart as Record<string, unknown>)
        : {};

    nextStats = {};
    const historySample: HistorySample = { t: now };
    let statChanged = false;

    for (const [k, rawVal] of Object.entries(incomingStats)) {
      if (
        k === 'points' ||
        k === 'pCoin' ||
        k === 'PCoin' ||
        k === 'P Coin' ||
        k === 'chocolate' ||
        k === 'cash' ||
        k === 'Money' ||
        k === 'power'
      ) {
        continue;
      }
      const numVal = toFiniteNumber(rawVal);
      const prevEntry = prevStats[k];

      if (numVal !== null) {
        const explicitStart = toFiniteNumber(sessionStart[k]);
        const startVal =
          explicitStart !== null
            ? explicitStart
            : prevEntry && typeof prevEntry.start === 'number'
              ? prevEntry.start
              : numVal;
        const prevCurrent =
          prevEntry && typeof prevEntry.current === 'number' ? prevEntry.current : numVal;
        const delta = numVal - prevCurrent;
        if (delta !== 0) statChanged = true;

        nextStats[k] = {
          current: numVal,
          delta,
          start: startVal,
          sessionGain: numVal - startVal,
        };
        historySample[k] = numVal;
      } else if (rawVal !== undefined && rawVal !== null) {
        const strVal = String(rawVal);
        if (!prevEntry || prevEntry.current !== strVal) statChanged = true;
        nextStats[k] = {
          current: strVal,
          delta: 0,
          start: strVal,
          sessionGain: 0,
        };
      }
    }

    const lastHist = history[history.length - 1];
    if (!lastHist || statChanged || now - lastHist.t >= HISTORY_MIN_INTERVAL_MS) {
      history.push(historySample);
      if (history.length > MAX_HISTORY) {
        history.splice(0, history.length - MAX_HISTORY);
      }
    }
  }

  const accountUsername = String(rawUsername || (prev && prev.username) || id);
  const accountDisplayName = String(
    rawDisplayName || (prev && prev.displayName) || accountUsername
  );

  const savedTrade = tradeRaw
    ? buildTradeEntry(
        existingTrades,
        { id, username: accountUsername, displayName: accountDisplayName },
        tradeRaw,
        now
      )
    : null;

  const savedMarketEvents =
    marketRaws.length > 0
      ? buildMarketEntries(
          existingMarketTx,
          { id, username: accountUsername, displayName: accountDisplayName },
          marketRaws,
          now
        )
      : [];

  const parsedMarketSummary =
    payload.marketSummary !== undefined
      ? normalizeMarketSummary(payload.marketSummary, now)
      : null;

  const inventoryObj =
    payload.inventory && typeof payload.inventory === 'object'
      ? (payload.inventory as Record<string, unknown>)
      : null;
  const rawFruitInventory =
    payload.fruitInventory ??
    (inventoryObj ? inventoryObj.fruits : undefined) ??
    payload.fruitsInventory;
  const parsedInventory =
    rawFruitInventory !== undefined ? normalizeFruitInventory(rawFruitInventory, now) : null;
  const effectiveFruitInventory = parsedInventory ?? (prev && prev.fruitInventory) ?? null;

  const rawBackpack =
    payload.backpack !== undefined
      ? payload.backpack
      : inventoryObj &&
          ('pets' in inventoryObj ||
            'eggs' in inventoryObj ||
            'equipment' in inventoryObj ||
            Array.isArray(inventoryObj.fruits))
        ? inventoryObj
        : undefined;
  const parsedBackpack = normalizeAccountBackpack(rawBackpack, parsedInventory, now);
  const nextBackpack = parsedBackpack ?? (prev && prev.backpack);

  const explicitRecentLoot = normalizeRecentLootList(payload.recentLoot, now);
  const autoDiffLoot = parsedBackpack ? diffBackpackLoot(prev?.backpack, parsedBackpack, now) : [];
  const prevRecentLoot = Array.isArray(prev?.recentLoot) ? prev.recentLoot : [];
  const nextRecentLoot =
    explicitRecentLoot ??
    (autoDiffLoot.length > 0
      ? [...autoDiffLoot, ...prevRecentLoot].slice(0, MAX_RECENT_LOOT)
      : prevRecentLoot);

  const rawLicenseKey = normalizeKey(
    String(
      payload.licenseKey ??
        payload.key ??
        opts?.headerKey ??
        ''
    )
  );
  let ownerKeyHash = (prev && prev.ownerKeyHash) || null;
  let ownerDiscordId = (prev && prev.ownerDiscordId) || null;
  if (rawLicenseKey) {
    const keyRec = await getKeyRecord(rawLicenseKey).catch(() => null);
    if (keyRec && !keyRec.revoked) {
      ownerKeyHash = sha256Hex(keyRec.key);
      if (keyRec.ownerDiscordId) {
        ownerDiscordId = keyRec.ownerDiscordId;
      }
    }
  }

  const uptimeSec = toFiniteNumber(payload.uptimeSec);
  const fpsCap = toFiniteNumber(payload.fpsCap);
  const tradesReceivedPayload = toFiniteNumber(payload.tradesReceived);
  const tradesSentPayload = toFiniteNumber(payload.tradesSent);
  const lastTradeAtPayload = toFiniteNumber(payload.lastTradeAt);

  const rawPlaceId = payload.placeId ?? (gameObj ? gameObj.placeId : undefined);
  const rawJobId = payload.jobId ?? (gameObj ? gameObj.jobId : undefined);

  let tradesReceived =
    tradesReceivedPayload !== null
      ? Math.max(0, Math.floor(tradesReceivedPayload))
      : (prev && prev.tradesReceived) || 0;
  let tradesSent =
    tradesSentPayload !== null
      ? Math.max(0, Math.floor(tradesSentPayload))
      : (prev && prev.tradesSent) || 0;
  if (savedTrade) {
    if (savedTrade.direction === 'received' && tradesReceivedPayload === null) {
      tradesReceived += 1;
    } else if (savedTrade.direction === 'sent' && tradesSentPayload === null) {
      tradesSent += 1;
    }
  }

  const role =
    payload.role != null
      ? String(payload.role)
      : savedTrade
        ? savedTrade.direction === 'received'
          ? 'storage'
          : 'farm'
        : prev && prev.role;

  const updatedAccount: AccountRecord = {
    id,
    userId:
      rawUserId != null && (typeof rawUserId === 'number' || typeof rawUserId === 'string')
        ? rawUserId
        : id,
    username: accountUsername,
    displayName: accountDisplayName,
    placeId:
      rawPlaceId != null && (typeof rawPlaceId === 'number' || typeof rawPlaceId === 'string')
        ? rawPlaceId
        : (prev && prev.placeId) || null,
    jobId: rawJobId != null ? String(rawJobId) : (prev && prev.jobId) || '',
    uptimeSec: uptimeSec !== null ? uptimeSec : (prev && prev.uptimeSec) || 0,
    headless:
      typeof payload.headless === 'boolean'
        ? payload.headless
        : prev
          ? Boolean(prev.headless)
          : true,
    fpsCap: fpsCap !== null ? fpsCap : (prev && prev.fpsCap) || 1,
    role,
    tradesReceived,
    tradesSent,
    lastTradeAt: savedTrade
      ? savedTrade.timestamp
      : lastTradeAtPayload !== null
        ? lastTradeAtPayload < 1e12
          ? lastTradeAtPayload * 1000
          : lastTradeAtPayload
        : (prev && prev.lastTradeAt) || null,
    fruitInventory: effectiveFruitInventory ?? undefined,
    backpack: nextBackpack,
    recentLoot: nextRecentLoot,
    ownerDiscordId,
    ownerKeyHash,
    marketSummary: parsedMarketSummary ?? (prev && prev.marketSummary),
    stats: nextStats,
    history,
    firstSeen: (prev && prev.firstSeen) || now,
    lastSeen: now,
  };

  if (usePg) {
    const sql = await ensurePg();
    const queries = [
      sql.query(
        `INSERT INTO afk_accounts (id, last_seen, data)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (id) DO UPDATE SET last_seen = EXCLUDED.last_seen, data = EXCLUDED.data`,
        [id, updatedAccount.lastSeen, JSON.stringify(updatedAccount)]
      ),
    ];
    if (savedTrade) {
      queries.push(
        sql.query(
          `INSERT INTO afk_trades (id, ts, data)
           VALUES ($1, $2, $3::jsonb)
           ON CONFLICT (id) DO NOTHING`,
          [savedTrade.id, savedTrade.timestamp, JSON.stringify(savedTrade)]
        )
      );
      queries.push(
        sql.query(
          `DELETE FROM afk_trades
           WHERE id NOT IN (SELECT id FROM afk_trades ORDER BY ts DESC LIMIT $1)`,
          [MAX_TRADES]
        )
      );
    }
    if (savedMarketEvents.length > 0) {
      for (const mItem of savedMarketEvents) {
        queries.push(
          sql.query(
            `INSERT INTO afk_market_tx (id, ts, data)
             VALUES ($1, $2, $3::jsonb)
             ON CONFLICT (id) DO NOTHING`,
            [mItem.id, mItem.timestamp, JSON.stringify(mItem)]
          )
        );
      }
      queries.push(
        sql.query(
          `DELETE FROM afk_market_tx
           WHERE id NOT IN (SELECT id FROM afk_market_tx ORDER BY ts DESC LIMIT $1)`,
          [MAX_MARKET_TX]
        )
      );
    }
    await sql.transaction(queries);
    return;
  }

  if (useRedis) {
    const cmds: (string | number)[][] = [
      ['HSET', REDIS_ACCOUNTS_KEY, id, JSON.stringify(updatedAccount)],
    ];
    if (savedTrade) {
      cmds.push(['LPUSH', REDIS_TRADES_KEY, JSON.stringify(savedTrade)]);
      cmds.push(['LTRIM', REDIS_TRADES_KEY, 0, MAX_TRADES - 1]);
    }
    if (savedMarketEvents.length > 0) {
      for (const mItem of savedMarketEvents) {
        cmds.push(['LPUSH', REDIS_MARKET_KEY, JSON.stringify(mItem)]);
      }
      cmds.push(['LTRIM', REDIS_MARKET_KEY, 0, MAX_MARKET_TX - 1]);
    }
    await redisPipeline(cmds);
    return;
  }

  const { store } = getGlobalState();
  store.accounts[id] = updatedAccount;
  if (savedTrade) {
    if (!Array.isArray(store.trades)) store.trades = [];
    store.trades.unshift(savedTrade);
    if (store.trades.length > MAX_TRADES) {
      store.trades.length = MAX_TRADES;
    }
  }
  if (savedMarketEvents.length > 0) {
    if (!Array.isArray(store.marketTransactions)) store.marketTransactions = [];
    for (const mItem of savedMarketEvents) {
      store.marketTransactions.unshift(mItem);
    }
    if (store.marketTransactions.length > MAX_MARKET_TX) {
      store.marketTransactions.length = MAX_MARKET_TX;
    }
  }
  scheduleSaveLocal();
  broadcastUpdate();
}

export async function buildDemoAccounts(): Promise<void> {
  const now = Date.now();
  const makeHistory = (
    baseTp: number,
    step: number,
    baseChoc: number,
    len: number,
    endTime: number
  ): HistorySample[] => {
    const arr: HistorySample[] = [];
    for (let i = 0; i < len; i++) {
      arr.push({
        t: endTime - (len - 1 - i) * 30000,
        TimePoints: baseTp + Math.floor(i * step),
        Chocolate: baseChoc + (i >= len - 2 ? 1 : 0),
      });
    }
    return arr;
  };

  const demo: AccountRecord[] = [
    {
      id: '9990001',
      userId: 9990001,
      username: 'hextorage',
      displayName: 'hextorage',
      role: 'storage',
      tradesReceived: 12,
      tradesSent: 0,
      lastTradeAt: now - 45000,
      marketSummary: {
        listed: 7,
        sold: 3,
        collected: 2,
        repriced: 1,
        hiddenCancelled: 1,
        timedOut: 1,
        revenue: 245,
        openListings: 4,
        maxListings: 10,
        inboxCount: 0,
        updatedAt: now,
      },
      placeId: 123456789,
      jobId: 'demo-storage-01',
      uptimeSec: 12400,
      headless: true,
      fpsCap: 1,
      fruitInventory: normalizeFruitInventory(
        [
          { name: 'Iron Pinecone', mutation: 'Glitched', giant: 620 },
          { name: 'Crystal Roots', mutation: 'Divine', giant: 0 },
          { name: 'Crystal Roots', mutation: 'Divine', giant: 540 },
          { name: 'Dragonfruit', mutation: 'Astral', giant: 0 },
          { name: 'Dragonfruit', mutation: 'Astral', giant: 0 },
          { name: 'Pineapple', mutation: 'Astral', giant: 320 },
          { name: 'Iron Pinecone', mutation: 'Void', giant: 0 },
          { name: 'Iron Pinecone', mutation: 'Void', giant: 0 },
          { name: 'Mango', mutation: 'Void', giant: 0 },
          { name: 'Coconut', mutation: 'Choco', giant: 0 },
          { name: 'Coconut', mutation: 'Choco', giant: 0 },
          { name: 'Apple', mutation: 'Normal', giant: 0 },
        ],
        now
      ) ?? undefined,
      stats: {
        TimePoints: { current: 1840, delta: 5, start: 620, sessionGain: 1220 },
        Chocolate: { current: 245, delta: 2, start: 180, sessionGain: 65 },
      },
      history: makeHistory(1700, 7.2, 240, 18, now),
      firstSeen: now - 12400000,
      lastSeen: now - 2000,
    },
    {
      id: '1001001',
      userId: 1001001,
      username: 'hexorz70',
      displayName: 'Hexorz',
      role: 'farm',
      tradesReceived: 0,
      tradesSent: 4,
      lastTradeAt: now - 45000,
      placeId: 123456789,
      jobId: 'demo-job-01',
      uptimeSec: 3845,
      headless: true,
      fpsCap: 15,
      fruitInventory: normalizeFruitInventory(
        [
          { name: 'Crystal Fruit', mutation: 'Void', giant: 0 },
          { name: 'Pineapple', mutation: 'Cosmic', giant: 240 },
          { name: 'Pineapple', mutation: 'Cosmic', giant: 0 },
          { name: 'Banana', mutation: 'Choco', giant: 0 },
          { name: 'Apple', mutation: 'Normal', giant: 0 },
          { name: 'Apple', mutation: 'Normal', giant: 0 },
        ],
        now
      ) ?? undefined,
      stats: {
        TimePoints: { current: 142, delta: 2, start: 66, sessionGain: 76 },
        Chocolate: { current: 4, delta: 0, start: 1, sessionGain: 3 },
      },
      history: makeHistory(110, 1.8, 3, 18, now),
      firstSeen: now - 3845000,
      lastSeen: now - 3000,
    },
    {
      id: '1001002',
      userId: 1001002,
      username: 'afk_alt02',
      displayName: 'Alt Runner 02',
      role: 'farm',
      placeId: 123456789,
      jobId: 'demo-job-02',
      uptimeSec: 2190,
      headless: true,
      fpsCap: 10,
      fruitInventory: normalizeFruitInventory(
        [
          { name: 'Starfruit', mutation: 'Astral', giant: 510 },
          { name: 'Mango', mutation: 'Galaxy', giant: 0 },
          { name: 'Orange', mutation: 'Normal', giant: 0 },
        ],
        now
      ) ?? undefined,
      stats: {
        TimePoints: { current: 98, delta: 1, start: 54, sessionGain: 44 },
        Chocolate: { current: 2, delta: 0, start: 0, sessionGain: 2 },
      },
      history: makeHistory(70, 1.5, 1, 18, now),
      firstSeen: now - 2190000,
      lastSeen: now - 9000,
    },
  ];

  const demoTrade: TradeRecord = {
    id: `${now - 45000}-demo1`,
    timestamp: now - 45000,
    source: 'save_store',
    direction: 'received',
    accountId: '9990001',
    accountUsername: 'hextorage',
    accountDisplayName: 'hextorage',
    partnerUsername: 'hexorz70',
    points: 185,
    chocolate: 3,
    fruitCount: 2,
    mutatedCount: 2,
    giantCount: 1,
    fruits: [
      { name: 'Crystal Fruit', mutation: 'Cosmic', giant: 240 },
      { name: 'Pineapple', mutation: 'Galaxy', giant: 0 },
    ],
  };

  const demoMarket: MarketTransactionRecord[] = [
    {
      id: `mkt-${now - 20000}-demo1`,
      timestamp: now - 20000,
      action: 'sold',
      accountId: '9990001',
      accountUsername: 'hextorage',
      accountDisplayName: 'hextorage',
      fruitName: 'Crystal Fruit',
      mutation: 'Void',
      giant: 0,
      currency: 'Points',
      price: 120,
      marketLowest: 120,
      note: 'Laku terjual di Market',
    },
    {
      id: `mkt-${now - 75000}-demo2`,
      timestamp: now - 75000,
      action: 'reprice',
      accountId: '9990001',
      accountUsername: 'hextorage',
      accountDisplayName: 'hextorage',
      fruitName: 'Grapes',
      mutation: 'Normal',
      giant: 310,
      currency: 'Points',
      price: 180,
      marketLowest: 180,
      ahead: 4,
      note: 'Hidden (4 cheaper) -> jual ulang',
    },
    {
      id: `mkt-${now - 140000}-demo3`,
      timestamp: now - 140000,
      action: 'timeout',
      accountId: '9990001',
      accountUsername: 'hextorage',
      accountDisplayName: 'hextorage',
      fruitName: 'Starfruit',
      mutation: 'Void',
      giant: 0,
      currency: 'Points',
      price: 65,
      note: 'Tidak laku 300 dtk -> ganti fruit lain',
    },
    {
      id: `mkt-${now - 190000}-demo4`,
      timestamp: now - 190000,
      action: 'listed',
      accountId: '9990001',
      accountUsername: 'hextorage',
      accountDisplayName: 'hextorage',
      fruitName: 'Pineapple',
      mutation: 'Cosmic',
      giant: 240,
      currency: 'Points',
      price: 95,
      marketLowest: 95,
    },
  ];

  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const [existingTrades, existingMarket] = await Promise.all([
      readTradesPg(1),
      readMarketTransactionsPg(1),
    ]);
    const queries = demo.map((acc) =>
      sql.query(
        `INSERT INTO afk_accounts (id, last_seen, data)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (id) DO UPDATE SET last_seen = EXCLUDED.last_seen, data = EXCLUDED.data`,
        [acc.id, acc.lastSeen, JSON.stringify(acc)]
      )
    );
    if (existingTrades.length === 0) {
      queries.push(
        sql.query(
          `INSERT INTO afk_trades (id, ts, data)
           VALUES ($1, $2, $3::jsonb)
           ON CONFLICT (id) DO NOTHING`,
          [demoTrade.id, demoTrade.timestamp, JSON.stringify(demoTrade)]
        )
      );
    }
    if (existingMarket.length === 0) {
      for (const mItem of demoMarket) {
        queries.push(
          sql.query(
            `INSERT INTO afk_market_tx (id, ts, data)
             VALUES ($1, $2, $3::jsonb)
             ON CONFLICT (id) DO NOTHING`,
            [mItem.id, mItem.timestamp, JSON.stringify(mItem)]
          )
        );
      }
    }
    await sql.transaction(queries);
    return;
  }

  if (isRedisConfigured()) {
    const [existingTrades, existingMarket] = await Promise.all([
      readTradesRedis(1),
      readMarketTransactionsRedis(1),
    ]);
    const cmds: (string | number)[][] = [];
    for (const acc of demo) {
      cmds.push(['HSET', REDIS_ACCOUNTS_KEY, acc.id, JSON.stringify(acc)]);
    }
    if (existingTrades.length === 0) {
      cmds.push(['LPUSH', REDIS_TRADES_KEY, JSON.stringify(demoTrade)]);
      cmds.push(['LTRIM', REDIS_TRADES_KEY, 0, MAX_TRADES - 1]);
    }
    if (existingMarket.length === 0) {
      for (const mItem of demoMarket.slice().reverse()) {
        cmds.push(['LPUSH', REDIS_MARKET_KEY, JSON.stringify(mItem)]);
      }
      cmds.push(['LTRIM', REDIS_MARKET_KEY, 0, MAX_MARKET_TX - 1]);
    }
    await redisPipeline(cmds);
    return;
  }

  const { store } = getGlobalState();
  for (const acc of demo) {
    store.accounts[acc.id] = acc;
  }
  if (!Array.isArray(store.trades) || store.trades.length === 0) {
    store.trades = [demoTrade];
  }
  if (!Array.isArray(store.marketTransactions) || store.marketTransactions.length === 0) {
    store.marketTransactions = demoMarket;
  }
  scheduleSaveLocal();
  broadcastUpdate();
}

export async function clearTrades(): Promise<number> {
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query('DELETE FROM afk_trades RETURNING id')) as Array<{ id: string }>;
    return rows.length;
  }
  if (isRedisConfigured()) {
    const len = await redisCommand<number>(['LLEN', REDIS_TRADES_KEY]);
    await redisCommand(['DEL', REDIS_TRADES_KEY]);
    return Number(len) || 0;
  }
  const { store } = getGlobalState();
  const count = Array.isArray(store.trades) ? store.trades.length : 0;
  store.trades = [];
  scheduleSaveLocal();
  broadcastUpdate();
  return count;
}

export async function clearMarketTransactions(): Promise<number> {
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query('DELETE FROM afk_market_tx RETURNING id')) as Array<{ id: string }>;
    return rows.length;
  }
  if (isRedisConfigured()) {
    const len = await redisCommand<number>(['LLEN', REDIS_MARKET_KEY]);
    await redisCommand(['DEL', REDIS_MARKET_KEY]);
    return Number(len) || 0;
  }
  const { store } = getGlobalState();
  const count = Array.isArray(store.marketTransactions) ? store.marketTransactions.length : 0;
  store.marketTransactions = [];
  scheduleSaveLocal();
  broadcastUpdate();
  return count;
}

export async function clearOfflineAccounts(timeoutSec?: number | null): Promise<number> {
  const cutoffMs =
    typeof timeoutSec === 'number' && Number.isFinite(timeoutSec) && timeoutSec > 0
      ? timeoutSec * 1000
      : OFFLINE_MS;
  const now = Date.now();

  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const cutoffTs = now - cutoffMs;
    const rows = (await sql.query(
      'DELETE FROM afk_accounts WHERE last_seen < $1 RETURNING id',
      [cutoffTs]
    )) as Array<{ id: string }>;
    return rows.length;
  }

  if (isRedisConfigured()) {
    const accounts = await readAccountsRedis();
    const toDelete: string[] = [];
    for (const [id, acc] of Object.entries(accounts)) {
      if (now - (acc.lastSeen || 0) > cutoffMs) {
        toDelete.push(id);
      }
    }
    if (toDelete.length > 0) {
      await redisCommand(['HDEL', REDIS_ACCOUNTS_KEY, ...toDelete]);
    }
    return toDelete.length;
  }

  const { store } = getGlobalState();
  let removed = 0;
  for (const [id, acc] of Object.entries(store.accounts)) {
    if (now - (acc.lastSeen || 0) > cutoffMs) {
      delete store.accounts[id];
      removed++;
    }
  }
  if (removed > 0) {
    scheduleSaveLocal();
    broadcastUpdate();
  }
  return removed;
}

export async function deleteAccount(id: string): Promise<boolean> {
  if (!id) return false;
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query('DELETE FROM afk_accounts WHERE id = $1 RETURNING id', [
      id,
    ])) as Array<{ id: string }>;
    return rows.length > 0;
  }
  if (isRedisConfigured()) {
    const removed = await redisCommand<number>(['HDEL', REDIS_ACCOUNTS_KEY, id]);
    return Number(removed) > 0;
  }
  const { store } = getGlobalState();
  if (Object.prototype.hasOwnProperty.call(store.accounts, id)) {
    delete store.accounts[id];
    scheduleSaveLocal();
    broadcastUpdate();
    return true;
  }
  return false;
}

export async function resetAccounts(): Promise<void> {
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    await sql.transaction([
      sql.query('DELETE FROM afk_accounts'),
      sql.query('DELETE FROM afk_trades'),
      sql.query('DELETE FROM afk_market_tx'),
    ]);
    return;
  }
  if (isRedisConfigured()) {
    await redisPipeline([
      ['DEL', REDIS_ACCOUNTS_KEY],
      ['DEL', REDIS_TRADES_KEY],
      ['DEL', REDIS_MARKET_KEY],
    ]);
    return;
  }
  const { store } = getGlobalState();
  store.accounts = {};
  store.trades = [];
  store.marketTransactions = [];
  scheduleSaveLocal();
  broadcastUpdate();
}

export async function getLuaScript(options: {
  target?: string | null;
  reqHost?: string | null;
  proto?: string | null;
  port: number;
}): Promise<string> {
  const content = await fs.promises.readFile(LUA_FILE, 'utf8');
  const { target, reqHost, proto, port } = options;
  const lanIps = getLanAddresses();
  const hostStr = reqHost || '';
  const isReqLoopback =
    !hostStr || hostStr.startsWith('127.0.0.1') || hostStr.startsWith('localhost');
  const scheme = proto === 'https' || process.env.VERCEL === '1' ? 'https' : 'http';

  let baseUrl: string;
  if (target === 'local') {
    baseUrl = `http://127.0.0.1:${port}`;
  } else if (target === 'lan' && lanIps.length > 0) {
    baseUrl = `http://${lanIps[0]}:${port}`;
  } else if (!isReqLoopback) {
    baseUrl = `${scheme}://${hostStr}`;
  } else if (lanIps.length > 0) {
    baseUrl = `http://${lanIps[0]}:${port}`;
  } else {
    baseUrl = `http://127.0.0.1:${port}`;
  }

  return content.replace(/http:\/\/127\.0\.0\.1:3456/g, baseUrl);
}
