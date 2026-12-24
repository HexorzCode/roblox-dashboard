import type { UserSessionPayload } from './user-auth';

export type DummyPersonaId = 'vip_active' | 'vip_unlinked' | 'free_user';

export interface DummyDiscordPersona {
  id: DummyPersonaId;
  discordId: string;
  username: string;
  displayName: string;
  avatarInitials: string;
  badge: string;
  description: string;
}

export interface UserCurrencyMetric {
  current: number;
  sessionGain: number;
  ratePerHour: number;
}

export interface UserAccountCurrencies {
  pCoin: UserCurrencyMetric;
  chocolate: UserCurrencyMetric;
  cash: UserCurrencyMetric;
  power: UserCurrencyMetric;
}

export interface UserBackpackPet {
  id: string;
  name: string;
  rarity: string;
  mutation: string;
  level: number;
  count: number;
}

export interface UserBackpackEgg {
  id: string;
  name: string;
  rarity: string;
  count: number;
}

export interface UserBackpackFruit {
  id: string;
  name: string;
  mutation: string;
  sizePercent: number;
  count: number;
}

export interface UserBackpackEquipment {
  id: string;
  name: string;
  slot: string;
  tier: string;
  bonus: string;
  count: number;
}

export interface UserAccountBackpack {
  pets: UserBackpackPet[];
  eggs: UserBackpackEgg[];
  fruits: UserBackpackFruit[];
  equipment: UserBackpackEquipment[];
}

export interface UserRecentLoot {
  id: string;
  accountId: string;
  accountUsername: string;
  category: 'pets' | 'eggs' | 'fruits' | 'equipment';
  itemName: string;
  detail: string;
  quantity: number;
  obtainedAt: number;
}

export interface UserRobloxAccount {
  id: string;
  userId: number;
  username: string;
  displayName: string;
  online: boolean;
  lastSeenSecAgo: number;
  uptimeSec: number;
  zoneLabel: string;
  jobId: string;
  fpsCap: number;
  headless: boolean;
  currencies: UserAccountCurrencies;
  backpack: UserAccountBackpack;
}

export interface UserDiscordRole {
  id: string;
  name: string;
  color: string;
  kind: 'owner' | 'staff' | 'premium' | 'member' | 'ping' | 'other';
}

export interface UserKeySummary {
  hasKey: boolean;
  isPremium: boolean;
  keyMasked: string | null;
  keyFull: string | null;
  kind: 'vip' | 'free' | 'none';
  source: 'sociabuzz' | 'admin' | 'lootlabs' | 'discord_role' | 'none';
  autoDetected: boolean;
  expiresAt: number | null;
  remainingLabel: string;
  boundSlotsUsed: number;
  boundSlotsMax: number;
}

export interface UserDashboardPayload {
  isDummy: boolean;
  tick: number;
  serverTime: number;
  user: {
    discordId: string;
    username: string;
    displayName: string;
    avatarInitials: string;
    persona: string;
    inGuild?: boolean;
    hasPremiumRole?: boolean;
    isStaff?: boolean;
    roles?: UserDiscordRole[];
  };
  keyInfo: UserKeySummary;
  totals: UserAccountCurrencies & {
    onlineAccounts: number;
    totalAccounts: number;
    totalPets: number;
    totalEggs: number;
    totalFruits: number;
    totalEquipment: number;
  };
  accounts: UserRobloxAccount[];
  recentLoot: UserRecentLoot[];
}

export const DUMMY_DEMO_VIP_KEY = 'VIP-DEMO-2026-KEY1';

export const DUMMY_DISCORD_PERSONAS: DummyDiscordPersona[] = [
  {
    id: 'vip_active',
    discordId: '110022003300440011',
    username: 'nabil_vip',
    displayName: 'Nabil (Premium)',
    avatarInitials: 'NV',
    badge: 'Premium Aktif • Auto Key',
    description:
      'Simulasi user Premium yang otomatis terbaca Premium Key-nya dari Discord dan punya akun Roblox online + item backpack.',
  },
  {
    id: 'vip_unlinked',
    discordId: '220033004400550022',
    username: 'raka_buyer',
    displayName: 'Raka (Belum Link Key)',
    avatarInitials: 'RB',
    badge: 'Test Link Key',
    description:
      'Simulasi user yang login Discord tapi key belum tertaut otomatis. Cocok untuk tes fitur Link Premium Key (pakai VIP-DEMO-2026-KEY1).',
  },
  {
    id: 'free_user',
    discordId: '330044005500660033',
    username: 'budi_free',
    displayName: 'Budi (Free / Non-Premium)',
    avatarInitials: 'BF',
    badge: 'Free Key Only',
    description:
      'Simulasi user yang hanya punya Free Key 12 jam sehingga tertahan di gerbang Premium.',
  },
];

export function findDummyPersona(id: string | undefined | null): DummyDiscordPersona {
  return (
    DUMMY_DISCORD_PERSONAS.find((p) => p.id === id) || DUMMY_DISCORD_PERSONAS[0]
  );
}

export function isValidDummyVipKey(raw: string): boolean {
  const clean = raw.trim().toUpperCase();
  if (clean === DUMMY_DEMO_VIP_KEY) return true;
  return /^(VIP|PREM|HX-VIP)-[A-Z0-9-]{6,}$/.test(clean);
}

function resolveDummyKeySummary(
  session: UserSessionPayload,
  linkedKey: string | null
): UserKeySummary {
  const now = Date.now();
  if (linkedKey && isValidDummyVipKey(linkedKey)) {
    const masked = `${linkedKey.slice(0, 8)}••••${linkedKey.slice(-4)}`;
    return {
      hasKey: true,
      isPremium: true,
      keyMasked: masked,
      keyFull: linkedKey,
      kind: 'vip',
      source: 'admin',
      autoDetected: false,
      expiresAt: now + 30 * 24 * 3600 * 1000,
      remainingLabel: '29 hari 23 jam',
      boundSlotsUsed: 3,
      boundSlotsMax: 5,
    };
  }

  if (session.persona === 'vip_active' || session.discordId === '110022003300440011') {
    const full = 'HX-VIP-9F4K-28MQ-7XLP';
    return {
      hasKey: true,
      isPremium: true,
      keyMasked: 'HX-VIP-9••••7XLP',
      keyFull: full,
      kind: 'vip',
      source: 'sociabuzz',
      autoDetected: true,
      expiresAt: now + 24 * 24 * 3600 * 1000 + 6 * 3600 * 1000,
      remainingLabel: '24 hari 6 jam',
      boundSlotsUsed: 3,
      boundSlotsMax: 5,
    };
  }

  if (session.persona === 'free_user' || session.discordId === '330044005500660033') {
    const full = 'HX2-FREE-48A1-9C2Z';
    return {
      hasKey: true,
      isPremium: false,
      keyMasked: 'HX2-FREE••••9C2Z',
      keyFull: full,
      kind: 'free',
      source: 'lootlabs',
      autoDetected: true,
      expiresAt: now + 9 * 3600 * 1000,
      remainingLabel: '9 jam 14 menit',
      boundSlotsUsed: 1,
      boundSlotsMax: 1,
    };
  }

  return {
    hasKey: false,
    isPremium: false,
    keyMasked: null,
    keyFull: null,
    kind: 'none',
    source: 'none',
    autoDetected: true,
    expiresAt: null,
    remainingLabel: 'Tidak ada',
    boundSlotsUsed: 0,
    boundSlotsMax: 0,
  };
}

function sumMetric(
  accounts: UserRobloxAccount[],
  key: keyof UserAccountCurrencies
): UserCurrencyMetric {
  return accounts.reduce(
    (acc, a) => {
      acc.current += a.currencies[key].current;
      acc.sessionGain += a.currencies[key].sessionGain;
      acc.ratePerHour += a.online ? a.currencies[key].ratePerHour : 0;
      return acc;
    },
    { current: 0, sessionGain: 0, ratePerHour: 0 }
  );
}

export function buildDummyUserDashboardData(
  session: UserSessionPayload,
  linkedKey: string | null,
  rawTick = 0
): UserDashboardPayload {
  const tick = Math.max(0, Math.min(500, Math.floor(Number(rawTick) || 0)));
  const now = Date.now();
  const keyInfo = resolveDummyKeySummary(session, linkedKey);

  if (!keyInfo.isPremium) {
    return {
      isDummy: true,
      tick,
      serverTime: now,
      user: {
        discordId: session.discordId,
        username: session.username,
        displayName: session.displayName,
        avatarInitials: session.avatarInitials,
        persona: session.persona,
      },
      keyInfo,
      totals: {
        pCoin: { current: 0, sessionGain: 0, ratePerHour: 0 },
        chocolate: { current: 0, sessionGain: 0, ratePerHour: 0 },
        cash: { current: 0, sessionGain: 0, ratePerHour: 0 },
        power: { current: 0, sessionGain: 0, ratePerHour: 0 },
        onlineAccounts: 0,
        totalAccounts: 0,
        totalPets: 0,
        totalEggs: 0,
        totalFruits: 0,
        totalEquipment: 0,
      },
      accounts: [],
      recentLoot: [],
    };
  }

  const accounts: UserRobloxAccount[] = [
    {
      id: '890123401',
      userId: 890123401,
      username: 'HexaFarm_01',
      displayName: 'Hexa Farm 01',
      online: true,
      lastSeenSecAgo: 4,
      uptimeSec: 15720 + tick * 45,
      zoneLabel: 'Zone 4 • Celestial Garden',
      jobId: 'a94d1e2b-81f0-49c3-b5a1-0092d11a77e1',
      fpsCap: 15,
      headless: true,
      currencies: {
        pCoin: {
          current: 148250 + tick * 620,
          sessionGain: 28450 + tick * 620,
          ratePerHour: 6520,
        },
        chocolate: {
          current: 54920 + tick * 240,
          sessionGain: 11200 + tick * 240,
          ratePerHour: 2560,
        },
        cash: {
          current: 3840500 + tick * 18500,
          sessionGain: 790500 + tick * 18500,
          ratePerHour: 181000,
        },
        power: {
          current: 92400 + tick * 310,
          sessionGain: 14100 + tick * 310,
          ratePerHour: 3230,
        },
      },
      backpack: {
        pets: [
          {
            id: 'pet-1',
            name: 'Celestial Kitsune',
            rarity: 'Mythic',
            mutation: 'Astral',
            level: 45,
            count: 1 + Math.floor(tick / 4),
          },
          {
            id: 'pet-2',
            name: 'Starlight Griffin',
            rarity: 'Legendary',
            mutation: 'Golden',
            level: 38,
            count: 3 + Math.floor(tick / 2),
          },
          {
            id: 'pet-3',
            name: 'Cocoa Slime',
            rarity: 'Epic',
            mutation: 'Normal',
            level: 22,
            count: 7 + tick,
          },
        ],
        eggs: [
          { id: 'egg-1', name: 'Celestial Egg', rarity: 'Celestial', count: 4 + Math.floor(tick / 2) },
          { id: 'egg-2', name: 'Crystal Egg', rarity: 'Crystal', count: 11 + tick },
          { id: 'egg-3', name: 'Golden Egg', rarity: 'Golden', count: 19 + tick * 2 },
        ],
        fruits: [
          { id: 'fr-1', name: 'Dragon Fruit', mutation: 'Astral', sizePercent: 142, count: 2 + Math.floor(tick / 3) },
          { id: 'fr-2', name: 'Moon Mango', mutation: 'Bloodmoon', sizePercent: 118, count: 5 + Math.floor(tick / 2) },
          { id: 'fr-3', name: 'Cocoa Bean', mutation: 'Normal', sizePercent: 94, count: 18 + tick },
        ],
        equipment: [
          { id: 'eq-1', name: 'Astral Harvester', slot: 'Weapon', tier: 'Tier V', bonus: '+38% Drop Rate', count: 1 },
          { id: 'eq-2', name: 'Lucky Clover Charm', slot: 'Charm', tier: 'Tier IV', bonus: '+22% Mutation', count: 2 },
          { id: 'eq-3', name: 'Swift Wind Boots', slot: 'Boots', tier: 'Tier III', bonus: '+18% Speed', count: 1 },
        ],
      },
    },
    {
      id: '890123402',
      userId: 890123402,
      username: 'HexaFarm_02',
      displayName: 'Hexa Farm 02',
      online: true,
      lastSeenSecAgo: 7,
      uptimeSec: 11280 + tick * 45,
      zoneLabel: 'Zone 3 • Crimson Meadow',
      jobId: 'c31b771a-44e2-40f9-911c-842100ab5510',
      fpsCap: 15,
      headless: true,
      currencies: {
        pCoin: {
          current: 96400 + tick * 480,
          sessionGain: 19100 + tick * 480,
          ratePerHour: 6090,
        },
        chocolate: {
          current: 41200 + tick * 195,
          sessionGain: 8900 + tick * 195,
          ratePerHour: 2840,
        },
        cash: {
          current: 2150000 + tick * 12400,
          sessionGain: 485000 + tick * 12400,
          ratePerHour: 154800,
        },
        power: {
          current: 68150 + tick * 240,
          sessionGain: 9800 + tick * 240,
          ratePerHour: 3120,
        },
      },
      backpack: {
        pets: [
          {
            id: 'pet-4',
            name: 'Crimson Wyvern',
            rarity: 'Legendary',
            mutation: 'Inferno',
            level: 34,
            count: 2 + Math.floor(tick / 3),
          },
          {
            id: 'pet-5',
            name: 'Emerald Bunny',
            rarity: 'Rare',
            mutation: 'Shiny',
            level: 20,
            count: 5 + tick,
          },
        ],
        eggs: [
          { id: 'egg-4', name: 'Crystal Egg', rarity: 'Crystal', count: 8 + tick },
          { id: 'egg-5', name: 'Basic Forest Egg', rarity: 'Basic', count: 24 + tick * 2 },
        ],
        fruits: [
          { id: 'fr-4', name: 'Sunburst Melon', mutation: 'Golden', sizePercent: 126, count: 4 + Math.floor(tick / 2) },
          { id: 'fr-5', name: 'Starberry', mutation: 'Cosmic', sizePercent: 105, count: 6 + tick },
        ],
        equipment: [
          { id: 'eq-4', name: 'Crimson Scythe', slot: 'Weapon', tier: 'Tier IV', bonus: '+28% Power', count: 1 },
          { id: 'eq-5', name: 'Magnet Ring', slot: 'Artifact', tier: 'Tier III', bonus: '+15% Pickup', count: 3 },
        ],
      },
    },
    {
      id: '890123403',
      userId: 890123403,
      username: 'HexaMain_Storage',
      displayName: 'Hexa Storage',
      online: true,
      lastSeenSecAgo: 11,
      uptimeSec: 6300 + tick * 45,
      zoneLabel: 'Trading Hub • VIP Server',
      jobId: 'f77e12d4-9811-4d30-a314-712098fe0219',
      fpsCap: 15,
      headless: true,
      currencies: {
        pCoin: {
          current: 412000 + tick * 150,
          sessionGain: 5200 + tick * 150,
          ratePerHour: 2970,
        },
        chocolate: {
          current: 128500 + tick * 80,
          sessionGain: 3100 + tick * 80,
          ratePerHour: 1770,
        },
        cash: {
          current: 12950000 + tick * 5000,
          sessionGain: 210000 + tick * 5000,
          ratePerHour: 120000,
        },
        power: {
          current: 154800 + tick * 120,
          sessionGain: 4200 + tick * 120,
          ratePerHour: 2400,
        },
      },
      backpack: {
        pets: [
          {
            id: 'pet-6',
            name: 'Void Sovereign',
            rarity: 'Mythic',
            mutation: 'Void',
            level: 50,
            count: 2,
          },
        ],
        eggs: [
          { id: 'egg-6', name: 'Celestial Egg', rarity: 'Celestial', count: 14 },
        ],
        fruits: [
          { id: 'fr-6', name: 'Galaxy Pineapple', mutation: 'Rainbow', sizePercent: 168, count: 3 },
          { id: 'fr-7', name: 'Frost Apple', mutation: 'Frozen', sizePercent: 132, count: 9 + Math.floor(tick / 3) },
        ],
        equipment: [
          { id: 'eq-6', name: 'Vault Core Amulet', slot: 'Artifact', tier: 'Tier V', bonus: '+50 Backpack', count: 1 },
        ],
      },
    },
    {
      id: '890123404',
      userId: 890123404,
      username: 'HexaAlt_04',
      displayName: 'Hexa Alt 04',
      online: false,
      lastSeenSecAgo: 480,
      uptimeSec: 4920,
      zoneLabel: 'Zone 2 • Emerald Plains',
      jobId: '102c90e1-22a3-4a11-889b-419820cc8004',
      fpsCap: 15,
      headless: true,
      currencies: {
        pCoin: { current: 31800, sessionGain: 4200, ratePerHour: 0 },
        chocolate: { current: 14600, sessionGain: 1900, ratePerHour: 0 },
        cash: { current: 840000, sessionGain: 112000, ratePerHour: 0 },
        power: { current: 24500, sessionGain: 3100, ratePerHour: 0 },
      },
      backpack: {
        pets: [
          { id: 'pet-7', name: 'Moss Fox', rarity: 'Rare', mutation: 'Normal', level: 16, count: 4 },
        ],
        eggs: [
          { id: 'egg-7', name: 'Basic Forest Egg', rarity: 'Basic', count: 12 },
        ],
        fruits: [
          { id: 'fr-8', name: 'Berry Cluster', mutation: 'Normal', sizePercent: 88, count: 14 },
        ],
        equipment: [
          { id: 'eq-7', name: 'Iron Sickle', slot: 'Weapon', tier: 'Tier II', bonus: '+12% Power', count: 1 },
        ],
      },
    },
  ];

  const recentLoot: UserRecentLoot[] = [
    {
      id: `loot-1-${tick}`,
      accountId: '890123401',
      accountUsername: 'HexaFarm_01',
      category: 'fruits',
      itemName: 'Dragon Fruit',
      detail: 'Astral • Giant 142%',
      quantity: 1,
      obtainedAt: now - 18_000,
    },
    {
      id: `loot-2-${tick}`,
      accountId: '890123401',
      accountUsername: 'HexaFarm_01',
      category: 'eggs',
      itemName: 'Celestial Egg',
      detail: 'Celestial Tier',
      quantity: 2,
      obtainedAt: now - 45_000,
    },
    {
      id: `loot-3-${tick}`,
      accountId: '890123402',
      accountUsername: 'HexaFarm_02',
      category: 'pets',
      itemName: 'Crimson Wyvern',
      detail: 'Legendary • Inferno Lv.34',
      quantity: 1,
      obtainedAt: now - 92_000,
    },
    {
      id: `loot-4-${tick}`,
      accountId: '890123401',
      accountUsername: 'HexaFarm_01',
      category: 'equipment',
      itemName: 'Lucky Clover Charm',
      detail: 'Charm • Tier IV (+22% Mutation)',
      quantity: 1,
      obtainedAt: now - 175_000,
    },
    {
      id: `loot-5-${tick}`,
      accountId: '890123403',
      accountUsername: 'HexaMain_Storage',
      category: 'fruits',
      itemName: 'Frost Apple',
      detail: 'Frozen • Giant 132%',
      quantity: 1,
      obtainedAt: now - 240_000,
    },
  ];

  const sumBucket = (key: keyof UserAccountBackpack) =>
    accounts.reduce(
      (sum, acc) => sum + acc.backpack[key].reduce((s, item) => s + item.count, 0),
      0
    );

  return {
    isDummy: true,
    tick,
    serverTime: now,
    user: {
      discordId: session.discordId,
      username: session.username,
      displayName: session.displayName,
      avatarInitials: session.avatarInitials,
      persona: session.persona,
    },
    keyInfo,
    totals: {
      pCoin: sumMetric(accounts, 'pCoin'),
      chocolate: sumMetric(accounts, 'chocolate'),
      cash: sumMetric(accounts, 'cash'),
      power: sumMetric(accounts, 'power'),
      onlineAccounts: accounts.filter((a) => a.online).length,
      totalAccounts: accounts.length,
      totalPets: sumBucket('pets'),
      totalEggs: sumBucket('eggs'),
      totalFruits: sumBucket('fruits'),
      totalEquipment: sumBucket('equipment'),
    },
    accounts,
    recentLoot,
  };
}
