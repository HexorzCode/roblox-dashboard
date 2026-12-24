import { resolveDiscordMemberRoles } from './discord-rest';
import { calcRatePerHour, getStatNum } from './format';
import {
  findKeysByOwnerDiscordId,
  maskKeyCode,
  sha256Hex,
} from './key-store';
import type { LicenseKeyRecord } from './key-types';
import { getSnapshot, OFFLINE_MS } from './store';
import type { UserSessionPayload } from './user-auth';
import type {
  UserAccountBackpack,
  UserAccountCurrencies,
  UserCurrencyMetric,
  UserDashboardPayload,
  UserKeySummary,
  UserRecentLoot,
  UserRobloxAccount,
} from './user-dummy';
import type { AccountRecord, FruitInventorySummary } from '@/types/dashboard';

function formatRemainingTime(expiresAt: number | null, now: number): string {
  if (expiresAt === null) return 'Permanen';
  const diffMs = Math.max(0, expiresAt - now);
  if (diffMs <= 0) return 'Kedaluwarsa';
  const totalMin = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMin / (60 * 24));
  const hours = Math.floor((totalMin % (60 * 24)) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days} hari ${hours} jam`;
  if (hours > 0) return `${hours} jam ${mins} menit`;
  return `${Math.max(1, mins)} menit`;
}

function isKeyActive(rec: LicenseKeyRecord, now: number): boolean {
  if (rec.revoked) return false;
  if (rec.expiresAt !== null && rec.expiresAt <= now) return false;
  return true;
}

function deriveFruitsFromSummary(summary?: FruitInventorySummary): UserAccountBackpack['fruits'] {
  if (!summary) return [];
  const out: UserAccountBackpack['fruits'] = [];
  for (const entry of summary.entries) {
    if (entry.fruits && Object.keys(entry.fruits).length > 0) {
      for (const [fruitName, count] of Object.entries(entry.fruits)) {
        if (count <= 0) continue;
        out.push({
          id: `fr-${fruitName.toLowerCase()}-${entry.mutation.toLowerCase()}`,
          name: fruitName,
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
  return out;
}

function mapMetric(acc: AccountRecord, keys: string[], online: boolean): UserCurrencyMetric {
  for (const k of keys) {
    if (acc.stats && Object.prototype.hasOwnProperty.call(acc.stats, k)) {
      return {
        current: getStatNum(acc, k, 'current'),
        sessionGain: getStatNum(acc, k, 'sessionGain'),
        ratePerHour: online ? calcRatePerHour(acc, k) : 0,
      };
    }
  }
  return { current: 0, sessionGain: 0, ratePerHour: 0 };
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

export async function buildRealUserDashboardData(
  session: UserSessionPayload
): Promise<UserDashboardPayload> {
  const now = Date.now();
  const [ownedKeys, roleInfo] = await Promise.all([
    findKeysByOwnerDiscordId(session.discordId),
    resolveDiscordMemberRoles(session.roleIds || []),
  ]);
  const activeVipKeys = ownedKeys.filter((k) => k.kind === 'vip' && isKeyActive(k, now));
  const activeFreeKeys = ownedKeys.filter((k) => k.kind === 'free' && isKeyActive(k, now));

  const primaryKey = activeVipKeys[0] || activeFreeKeys[0] || null;
  const hasActiveVipKey = activeVipKeys.length > 0;
  const isPremium = hasActiveVipKey || roleInfo.hasPremiumRole || roleInfo.isStaff;

  const userProfile = {
    discordId: session.discordId,
    username: session.username,
    displayName: session.displayName,
    avatarInitials: session.avatarInitials,
    persona: session.persona,
    inGuild: session.inGuild,
    hasPremiumRole: roleInfo.hasPremiumRole,
    isStaff: roleInfo.isStaff,
    roles: roleInfo.roles.map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      kind: r.kind,
    })),
  };

  let keyInfo: UserKeySummary;
  if (primaryKey && hasActiveVipKey) {
    const slotCount = Object.keys(primaryKey.users || {}).length;
    keyInfo = {
      hasKey: true,
      isPremium: true,
      keyMasked: maskKeyCode(primaryKey.key),
      keyFull: primaryKey.key,
      kind: primaryKey.kind,
      source:
        primaryKey.source === 'sociabuzz'
          ? 'sociabuzz'
          : primaryKey.source === 'lootlabs'
            ? 'lootlabs'
            : 'admin',
      autoDetected: true,
      expiresAt: primaryKey.expiresAt,
      remainingLabel: formatRemainingTime(primaryKey.expiresAt, now),
      boundSlotsUsed: slotCount,
      boundSlotsMax: Math.max(5, slotCount),
    };
  } else if (roleInfo.hasPremiumRole || roleInfo.isStaff) {
    keyInfo = {
      hasKey: Boolean(primaryKey),
      isPremium: true,
      keyMasked: primaryKey ? maskKeyCode(primaryKey.key) : null,
      keyFull: primaryKey ? primaryKey.key : null,
      kind: 'vip',
      source: 'discord_role',
      autoDetected: true,
      expiresAt: primaryKey?.expiresAt ?? null,
      remainingLabel: roleInfo.isStaff ? 'Staff / Owner Role' : 'Premium User Role',
      boundSlotsUsed: primaryKey ? Object.keys(primaryKey.users || {}).length : 0,
      boundSlotsMax: 5,
    };
  } else if (primaryKey) {
    const slotCount = Object.keys(primaryKey.users || {}).length;
    keyInfo = {
      hasKey: true,
      isPremium: false,
      keyMasked: maskKeyCode(primaryKey.key),
      keyFull: primaryKey.key,
      kind: primaryKey.kind,
      source:
        primaryKey.source === 'sociabuzz'
          ? 'sociabuzz'
          : primaryKey.source === 'lootlabs'
            ? 'lootlabs'
            : 'admin',
      autoDetected: true,
      expiresAt: primaryKey.expiresAt,
      remainingLabel: formatRemainingTime(primaryKey.expiresAt, now),
      boundSlotsUsed: slotCount,
      boundSlotsMax: 1,
    };
  } else {
    keyInfo = {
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

  if (!isPremium) {
    return {
      isDummy: false,
      tick: 0,
      serverTime: now,
      user: userProfile,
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

  const vipKeyHashes = new Set(activeVipKeys.map((k) => sha256Hex(k.key)));
  const boundUserIds = new Set<string>();
  const boundUsernames = new Set<string>();

  for (const kRec of activeVipKeys) {
    if (!kRec.users) continue;
    for (const usage of Object.values(kRec.users)) {
      if (usage.userId != null) {
        boundUserIds.add(String(usage.userId));
      }
      if (usage.username) {
        boundUsernames.add(usage.username.toLowerCase());
      }
    }
  }

  const snapshot = await getSnapshot();
  const matchedRaw = snapshot.accounts.filter((acc) => {
    if (acc.ownerDiscordId && acc.ownerDiscordId === session.discordId) return true;
    if (acc.ownerKeyHash && vipKeyHashes.has(acc.ownerKeyHash)) return true;
    if (acc.userId != null && boundUserIds.has(String(acc.userId))) return true;
    if (acc.username && boundUsernames.has(acc.username.toLowerCase())) return true;
    return false;
  });

  const accounts: UserRobloxAccount[] = matchedRaw
    .map((acc) => {
      const online = now - (acc.lastSeen || 0) <= OFFLINE_MS;
      const lastSeenSecAgo = Math.max(0, Math.floor((now - (acc.lastSeen || now)) / 1000));
      const numericUid = Number(acc.userId);

      const backpack: UserAccountBackpack = acc.backpack
        ? {
            pets: acc.backpack.pets || [],
            eggs: acc.backpack.eggs || [],
            fruits:
              (acc.backpack.fruits && acc.backpack.fruits.length > 0
                ? acc.backpack.fruits
                : deriveFruitsFromSummary(acc.fruitInventory)) || [],
            equipment: acc.backpack.equipment || [],
          }
        : {
            pets: [],
            eggs: [],
            fruits: deriveFruitsFromSummary(acc.fruitInventory),
            equipment: [],
          };

      return {
        id: acc.id,
        userId: Number.isFinite(numericUid) ? numericUid : 0,
        username: acc.username,
        displayName: acc.displayName || acc.username,
        online,
        lastSeenSecAgo,
        uptimeSec: acc.uptimeSec || 0,
        zoneLabel: acc.placeId ? `Place ${acc.placeId}` : 'Roblox Server',
        jobId: acc.jobId || '',
        fpsCap: acc.fpsCap || 15,
        headless: Boolean(acc.headless),
        currencies: {
          pCoin: mapMetric(acc, ['TimePoints', 'PCoin', 'P Coin'], online),
          chocolate: mapMetric(acc, ['Chocolate'], online),
          cash: mapMetric(acc, ['Cash', 'Money'], online),
          power: mapMetric(acc, ['Power', 'Force'], online),
        },
        backpack,
      };
    })
    .sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return a.username.localeCompare(b.username);
    });

  const recentLoot: UserRecentLoot[] = [];
  for (const acc of matchedRaw) {
    if (!Array.isArray(acc.recentLoot)) continue;
    for (const item of acc.recentLoot) {
      recentLoot.push({
        id: `${acc.id}-${item.id}`,
        accountId: acc.id,
        accountUsername: acc.username,
        category: item.category,
        itemName: item.itemName,
        detail: item.detail,
        quantity: item.quantity,
        obtainedAt: item.obtainedAt,
      });
    }
  }
  recentLoot.sort((a, b) => b.obtainedAt - a.obtainedAt);

  const sumBucket = (key: keyof UserAccountBackpack) =>
    accounts.reduce(
      (sum, acc) => sum + acc.backpack[key].reduce((s, item) => s + item.count, 0),
      0
    );

  return {
    isDummy: false,
    tick: 0,
    serverTime: now,
    user: userProfile,
    keyInfo: {
      ...keyInfo,
      boundSlotsUsed: Math.max(keyInfo.boundSlotsUsed, accounts.length),
    },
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
    recentLoot: recentLoot.slice(0, 30),
  };
}
