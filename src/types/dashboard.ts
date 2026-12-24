import type { StorageMode } from '@/lib/postgres';

export interface StatEntry {
  current: number | string;
  delta: number;
  start: number | string;
  sessionGain: number;
}

export interface HistorySample {
  t: number;
  [key: string]: number | string;
}

export interface TradeFruitItem {
  name: string;
  mutation: string;
  giant: number;
}

export interface FruitInventoryEntry {
  mutation: string;
  count: number;
  giantCount: number;
  fruits?: Record<string, number>;
}

export interface FruitInventorySummary {
  total: number;
  mutatedTotal: number;
  giantTotal: number;
  byMutation: Record<string, number>;
  entries: FruitInventoryEntry[];
  updatedAt: number;
}

export interface BackpackPetItem {
  id: string;
  name: string;
  rarity: string;
  mutation: string;
  level: number;
  count: number;
}

export interface BackpackEggItem {
  id: string;
  name: string;
  rarity: string;
  count: number;
}

export interface BackpackFruitItem {
  id: string;
  name: string;
  mutation: string;
  sizePercent: number;
  count: number;
}

export interface BackpackEquipmentItem {
  id: string;
  name: string;
  slot: string;
  tier: string;
  bonus: string;
  count: number;
}

export interface AccountBackpack {
  pets: BackpackPetItem[];
  eggs: BackpackEggItem[];
  fruits: BackpackFruitItem[];
  equipment: BackpackEquipmentItem[];
  updatedAt: number;
}

export interface RecentLootItem {
  id: string;
  category: 'pets' | 'eggs' | 'fruits' | 'equipment';
  itemName: string;
  detail: string;
  quantity: number;
  obtainedAt: number;
}

export interface TradeRecord {
  id: string;
  txKey?: string;
  timestamp: number;
  source: string;
  direction: 'received' | 'sent';
  accountId: string;
  accountUsername: string;
  accountDisplayName: string;
  partnerUsername: string;
  partnerDisplayName?: string;
  partnerUserId?: number | string | null;
  points: number;
  chocolate: number;
  fruitCount: number;
  mutatedCount: number;
  giantCount: number;
  fruits: TradeFruitItem[];
  batchCount?: number;
  summary?: string;
}

export type MarketAction =
  | 'listed'
  | 'sold'
  | 'collected'
  | 'reprice'
  | 'hidden_cancel'
  | 'timeout'
  | 'cancelled'
  | 'bought';

export type MutationSignalStatus = 'active' | 'claimed' | 'expired';

export interface MutationPosition {
  x: number;
  y: number;
  z: number;
}

export interface MutationSignalRecord {
  id: string;
  placeId: number;
  jobId: string;
  zone: number;
  zoneName: string;
  mutation: string;
  fruitName: string;
  sizePercent: number;
  position: MutationPosition;
  workerUsername: string;
  detectedAt: number;
  expiresAt: number;
  status: MutationSignalStatus;
}

export interface MarketTransactionRecord {
  id: string;
  txKey?: string;
  timestamp: number;
  action: MarketAction;
  accountId: string;
  accountUsername: string;
  accountDisplayName: string;
  fruitName: string;
  mutation: string;
  giant: number;
  currency: string;
  price: number;
  marketLowest?: number | null;
  ahead?: number | null;
  listingId?: string | null;
  note?: string;
}

export interface MarketAccountSummary {
  listed: number;
  sold: number;
  collected: number;
  repriced: number;
  hiddenCancelled: number;
  timedOut: number;
  revenue: number;
  openListings: number;
  maxListings: number;
  inboxCount: number;
  updatedAt: number;
}

export interface AccountRecord {
  id: string;
  userId: number | string;
  username: string;
  displayName: string;
  placeId: number | string | null;
  jobId: string;
  uptimeSec: number;
  headless: boolean;
  fpsCap: number;
  role?: 'storage' | 'farm' | string;
  tradesReceived?: number;
  tradesSent?: number;
  lastTradeAt?: number | null;
  fruitInventory?: FruitInventorySummary;
  backpack?: AccountBackpack;
  recentLoot?: RecentLootItem[];
  ownerDiscordId?: string | null;
  ownerKeyHash?: string | null;
  marketSummary?: MarketAccountSummary;
  stats: Record<string, StatEntry>;
  history: HistorySample[];
  firstSeen: number;
  lastSeen: number;
}

export interface DashboardSnapshot {
  serverTime: number;
  accounts: AccountRecord[];
  trades: TradeRecord[];
  marketTransactions: MarketTransactionRecord[];
  storageMode?: StorageMode;
}

export interface AccountStatus {
  state: 'online' | 'stale' | 'offline';
  label: string;
  age: number;
}

export type FilterMode = 'all' | 'online' | 'offline';

export type SortMode = 'online' | 'tp-desc' | 'choc-desc' | 'uptime-desc' | 'name-asc';

export interface ServerInfo {
  port: number;
  localUrl: string;
  reportLocalUrl: string;
  publicUrl: string;
  reportPublicUrl: string;
  isCloud: boolean;
  storageMode: StorageMode;
  lanIps: string[];
  lanUrls: string[];
  reportLanUrls: string[];
}
