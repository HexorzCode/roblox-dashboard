import type { StorageMode } from './postgres';

export type KeyKind = 'free' | 'vip';

export interface KeyUserUsage {
  username: string;
  userId?: number | null;
  firstSeenAt: number;
  lastSeenAt: number;
  useCount: number;
  playedMs?: number;
  offline?: boolean;
  hwidDisplay?: string | null;
  hwidSource?: string | null;
  hwidHashPrefix?: string | null;
}

export interface KeyUserView {
  username: string;
  userId: number | null;
  firstSeenAt: number;
  lastSeenAt: number;
  useCount: number;
  playedMs: number;
  active: boolean;
  hwidDisplay: string | null;
  hwidSource: string | null;
  hwidHashPrefix: string | null;
}

export interface HwidMismatchInfo {
  username: string | null;
  hwidDisplay: string;
  hwidSource: string | null;
  hwidHashPrefix: string;
  at: number;
}

export interface LicenseKeyRecord {
  key: string;
  kind: KeyKind;
  createdAt: number; // unix ms
  expiresAt: number | null; // null = permanent
  revoked: boolean;
  note: string;
  bindHwid: boolean;
  hwidHash: string | null;
  hwidHashGlobal?: string | null;
  clientIdHash?: string | null;
  hwidDisplay?: string | null;
  hwidSource?: string | null;
  hwidBoundAt?: number | null;
  hwidMismatchCount?: number;
  lastMismatch?: HwidMismatchInfo | null;
  lastHwidResetAt?: number | null;
  hwidResetCount?: number;
  ownerDiscordId?: string | null;
  lastUsedAt: number | null;
  useCount: number;
  lastUsername: string | null;
  users?: Record<string, KeyUserUsage>;
  source: 'lootlabs' | 'admin' | 'dev' | 'sociabuzz';
}

export interface KeyChallengeRecord {
  sid: string;
  createdAt: number;
  expiresAt: number;
  ipHash: string;
  claimToken: string;
  verifiedByPostback: boolean;
  postbackAt: number | null;
  claimedKey: string | null;
  claimedAt: number | null;
  ttlHours: number;
  mode: 'lootlabs' | 'dev';
}

export interface KeyStats {
  totalKeys: number;
  activeFreeKeys: number;
  activeVipKeys: number;
  expiredKeys: number;
  revokedKeys: number;
  totalClaims: number;
  totalVerifications: number;
  totalPostbacks: number;
  activeUsersNow?: number;
}

export interface KeyConfigStatus {
  storageMode: StorageMode;
  adminPasswordSet: boolean;
  sessionSecretSet: boolean;
  defaultTtlHours: number;
  publicSiteUrl: string;
  lootlabsBaseLinkSet: boolean;
  lootlabsApiTokenSet: boolean;
  lootlabsPostbackSecretSet: boolean;
  lootlabsRequirePostback: boolean;
  lastPostbackDebug?: string | null;
}

export interface PublicKeyView {
  key: string;
  kind: KeyKind;
  createdAt: number;
  expiresAt: number | null;
  revoked: boolean;
  expired: boolean;
  note: string;
  bindHwid: boolean;
  hwidBound: boolean;
  deviceCode: string | null;
  hwidDisplay: string | null;
  hwidSource: string | null;
  hwidHashPrefix: string | null;
  hwidBoundAt: number | null;
  hwidMismatchCount: number;
  lastMismatch: HwidMismatchInfo | null;
  lastUsedAt: number | null;
  useCount: number;
  lastUsername: string | null;
  users: KeyUserView[];
  activeUsersCount: number;
  totalPlayedMs: number;
  source: 'lootlabs' | 'admin' | 'dev' | 'sociabuzz';
}

export interface VerifyKeyResult {
  valid: boolean;
  reason?:
    | 'missing_key'
    | 'not_found'
    | 'revoked'
    | 'expired'
    | 'hwid_required'
    | 'hwid_not_found'
    | 'hwid_mismatch'
    | 'rate_limited'
    | 'same_key'
    | 'already_permanent'
    | 'downgrade_blocked'
    | 'free_still_active';
  message: string;
  key?: string;
  recoveredByHwid?: boolean;
  type?: KeyKind;
  expiresAt?: number | null;
  remainingSec?: number | null;
  extended?: boolean;
  addedSec?: number | null;
  note?: string;
}
