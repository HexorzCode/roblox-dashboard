export type KeyKind = 'free' | 'vip';

export interface LicenseKeyRecord {
  key: string;
  kind: KeyKind;
  createdAt: number; // unix ms
  expiresAt: number | null; // null = permanent
  revoked: boolean;
  note: string;
  bindHwid: boolean;
  hwidHash: string | null;
  lastUsedAt: number | null;
  useCount: number;
  lastUsername: string | null;
  source: 'lootlabs' | 'admin' | 'dev';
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
}

export interface KeyConfigStatus {
  storageMode: 'redis' | 'local';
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
  lastUsedAt: number | null;
  useCount: number;
  lastUsername: string | null;
  source: 'lootlabs' | 'admin' | 'dev';
}

export interface VerifyKeyResult {
  valid: boolean;
  reason?:
    | 'missing_key'
    | 'not_found'
    | 'revoked'
    | 'expired'
    | 'hwid_required'
    | 'hwid_mismatch'
    | 'rate_limited';
  message: string;
  type?: KeyKind;
  expiresAt?: number | null;
  remainingSec?: number | null;
  note?: string;
}
