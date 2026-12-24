import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensurePg, isPostgresConfigured, parseJsonRow } from './postgres';
import { getStorageMode, isRedisConfigured, redisCommand, redisPipeline } from './redis';
import type {
  KeyChallengeRecord,
  KeyConfigStatus,
  KeyKind,
  KeyStats,
  KeyUserUsage,
  KeyUserView,
  LicenseKeyRecord,
  PublicKeyView,
  VerifyKeyResult,
} from './key-types';

const REDIS_KEYS_SET = 'hxkey:all';
const REDIS_KEY_PREFIX = 'hxkey:key:';
const REDIS_HWID_INDEX_PREFIX = 'hxkey:hwid:';
const REDIS_CID_INDEX_PREFIX = 'hxkey:cid:';
const REDIS_SID_PREFIX = 'hxkey:sid:';
const REDIS_RL_PREFIX = 'hxkey:rl:';
const REDIS_STATS_KEY = 'hxkey:stats';
const REDIS_LAST_POSTBACK_KEY = 'hxkey:last_postback';
const REDIS_HWID_RESET_CD_PREFIX = 'hxkey:hwid_reset_cd:';

export const HWID_RESET_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 1 day

const LOCAL_FILE_PATH = path.join(process.cwd(), 'keys-data.json');
const CHALLENGE_TTL_MS = 30 * 60 * 1000; // 30 min
const MIN_CLAIM_ELAPSED_MS_NO_POSTBACK = 10 * 1000;
const ACTIVE_USER_WINDOW_MS = 3 * 60 * 1000; // 3 min (heartbeat persists every ~90s)
const HEARTBEAT_PERSIST_INTERVAL_MS = 90 * 1000;
const MAX_STORED_USERS_PER_KEY = 50;

interface LocalKeyDb {
  keys: Record<string, LicenseKeyRecord>;
  challenges: Record<string, KeyChallengeRecord>;
  hwidResetCooldowns?: Record<string, number>;
  stats: {
    totalClaims: number;
    totalVerifications: number;
    totalPostbacks: number;
  };
}

const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function getSessionSecret(): string {
  const raw = (process.env.KEY_SESSION_SECRET || '').trim();
  if (raw.length >= 16) return raw;
  // Derive a stable fallback from admin password + runtime hint only for local/dev safety
  const fallback = (process.env.KEY_ADMIN_PASSWORD || '').trim();
  if (fallback) {
    return crypto.createHash('sha256').update(`hxkey:${fallback}`).digest('hex');
  }
  return 'hexahub-v2-dev-secret-change-me-in-vercel';
}

export function getDefaultTtlHours(): number {
  const n = Number(process.env.KEY_DEFAULT_TTL_HOURS || '12');
  if (!Number.isFinite(n) || n <= 0) return 12;
  return Math.min(24 * 30, Math.max(1, Math.round(n)));
}

export function isRequirePostback(): boolean {
  const raw = (process.env.LOOTLABS_REQUIRE_POSTBACK ?? '').trim().toLowerCase();
  if (raw === '0' || raw === 'false' || raw === 'no') return false;
  if (raw === '1' || raw === 'true' || raw === 'yes') return true;
  // Default: require postback whenever a postback secret is configured
  return Boolean((process.env.LOOTLABS_POSTBACK_SECRET || '').trim());
}

export function resolvePublicSiteUrl(req?: Request): string {
  const envUrl = (process.env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  if (envUrl) return envUrl;
  if (req) {
    const proto = req.headers.get('x-forwarded-proto') || 'http';
    const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || 'localhost:3456';
    return `${proto}://${host}`.replace(/\/+$/, '');
  }
  return 'http://localhost:3456';
}

export function getKeyConfigStatus(req?: Request): KeyConfigStatus {
  return {
    storageMode: getStorageMode(),
    adminPasswordSet: Boolean((process.env.KEY_ADMIN_PASSWORD || '').trim()),
    sessionSecretSet: (process.env.KEY_SESSION_SECRET || '').trim().length >= 16,
    defaultTtlHours: getDefaultTtlHours(),
    publicSiteUrl: resolvePublicSiteUrl(req),
    lootlabsBaseLinkSet: Boolean((process.env.LOOTLABS_BASE_LINK || '').trim()),
    lootlabsApiTokenSet: Boolean((process.env.LOOTLABS_API_TOKEN || '').trim()),
    lootlabsPostbackSecretSet: Boolean((process.env.LOOTLABS_POSTBACK_SECRET || '').trim()),
    lootlabsRequirePostback: isRequirePostback(),
  };
}

export function getClientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) {
    const first = fwd.split(',')[0]?.trim();
    if (first) return first;
  }
  const real = req.headers.get('x-real-ip')?.trim();
  if (real) return real;
  return 'unknown';
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function hmacHex(input: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(input).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function normalizeKey(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function generateKeyString(prefix: 'HX2' | 'PREM' | 'VIP'): string {
  const bytes = crypto.randomBytes(12);
  const chars: string[] = [];
  for (let i = 0; i < 12; i++) {
    chars.push(KEY_ALPHABET[bytes[i] % KEY_ALPHABET.length]);
  }
  const body = chars.join('');
  return `${prefix}-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

// ---------------------------------------------------------------------------
// Local JSON fallback (for `next dev` without Upstash Redis)
// ---------------------------------------------------------------------------

async function readLocalDb(): Promise<LocalKeyDb> {
  try {
    const raw = await fs.readFile(LOCAL_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalKeyDb>;
    return {
      keys: parsed.keys && typeof parsed.keys === 'object' ? parsed.keys : {},
      challenges:
        parsed.challenges && typeof parsed.challenges === 'object' ? parsed.challenges : {},
      hwidResetCooldowns:
        parsed.hwidResetCooldowns && typeof parsed.hwidResetCooldowns === 'object'
          ? parsed.hwidResetCooldowns
          : {},
      stats: {
        totalClaims: Number(parsed.stats?.totalClaims || 0),
        totalVerifications: Number(parsed.stats?.totalVerifications || 0),
        totalPostbacks: Number(parsed.stats?.totalPostbacks || 0),
      },
    };
  } catch {
    return {
      keys: {},
      challenges: {},
      stats: { totalClaims: 0, totalVerifications: 0, totalPostbacks: 0 },
    };
  }
}

async function writeLocalDb(db: LocalKeyDb): Promise<void> {
  // Prune expired challenges automatically
  const now = Date.now();
  for (const [sid, ch] of Object.entries(db.challenges)) {
    if (now > ch.expiresAt + 60_000) {
      delete db.challenges[sid];
    }
  }
  await fs.writeFile(LOCAL_FILE_PATH, JSON.stringify(db, null, 2), 'utf8');
}

function normalizeHwidInput(raw: string | undefined | null): string {
  const s = String(raw || '')
    .replace(/[\r\n\t\0]+/g, '')
    .trim()
    .slice(0, 128);
  const lower = s.toLowerCase();
  if (!s || lower === 'nil' || lower === 'unknown' || lower === 'null') return '';
  return s;
}

function makeDeviceCodeFromHash(hashHex: string | null | undefined): string | null {
  if (!hashHex || hashHex.length < 8) return null;
  const up = hashHex.slice(0, 8).toUpperCase();
  return `DEV-${up.slice(0, 4)}-${up.slice(4, 8)}`;
}

function detectHwidSource(hwid: string, provided?: string | null): string {
  const cleanProv = String(provided || '').trim().toLowerCase().slice(0, 24);
  if (cleanProv === 'gethwid' || cleanProv === 'client_id' || cleanProv === 'uid_fallback') {
    return cleanProv;
  }
  if (/^uid-\d+$/i.test(hwid)) return 'uid_fallback';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(hwid)) return 'client_id';
  return 'gethwid';
}

function buildPublicUserList(rec: LicenseKeyRecord, now: number): KeyUserView[] {
  const entries = rec.users ? Object.values(rec.users) : [];
  if (entries.length === 0 && rec.lastUsername) {
    const seenAt = rec.lastUsedAt ?? rec.createdAt;
    const estPlayedMs = rec.lastUsedAt ? Math.max(0, rec.lastUsedAt - rec.createdAt) : 0;
    return [
      {
        username: rec.lastUsername,
        userId: null,
        firstSeenAt: rec.createdAt,
        lastSeenAt: seenAt,
        useCount: rec.useCount || 1,
        playedMs: estPlayedMs,
        active: Boolean(
          rec.lastUsedAt &&
            !rec.revoked &&
            (rec.expiresAt === null || now < rec.expiresAt) &&
            now - rec.lastUsedAt <= ACTIVE_USER_WINDOW_MS
        ),
        hwidDisplay: rec.hwidDisplay || null,
        hwidSource: rec.hwidSource || null,
        hwidHashPrefix: rec.hwidHash ? rec.hwidHash.slice(0, 12) : null,
      },
    ];
  }

  const keyUsable = !rec.revoked && (rec.expiresAt === null || now < rec.expiresAt);
  return entries
    .map((u) => {
      const firstSeenAt = u.firstSeenAt || u.lastSeenAt || now;
      const lastSeenAt = u.lastSeenAt || firstSeenAt || now;
      const fallbackPlayedMs = Math.max(0, lastSeenAt - firstSeenAt);
      const playedMs =
        typeof u.playedMs === 'number' && Number.isFinite(u.playedMs) && u.playedMs >= 0
          ? u.playedMs
          : fallbackPlayedMs;
      return {
        username: u.username,
        userId: typeof u.userId === 'number' && Number.isFinite(u.userId) ? u.userId : null,
        firstSeenAt,
        lastSeenAt,
        useCount: Number(u.useCount || 1),
        playedMs,
        active: Boolean(keyUsable && !u.offline && now - lastSeenAt <= ACTIVE_USER_WINDOW_MS),
        hwidDisplay: u.hwidDisplay || null,
        hwidSource: u.hwidSource || null,
        hwidHashPrefix: u.hwidHashPrefix || null,
      };
    })
    .sort((a, b) => Number(b.active) - Number(a.active) || b.lastSeenAt - a.lastSeenAt);
}

function toPublicView(rec: LicenseKeyRecord, now = Date.now()): PublicKeyView {
  const expired = rec.expiresAt !== null && now >= rec.expiresAt;
  const users = buildPublicUserList(rec, now);
  const activeUsersCount = users.reduce((acc, u) => acc + (u.active ? 1 : 0), 0);
  const totalPlayedMs = users.reduce((acc, u) => acc + (u.playedMs || 0), 0);
  const deviceCode = rec.clientIdHash
    ? makeDeviceCodeFromHash(rec.clientIdHash)
    : rec.hwidHashGlobal
      ? makeDeviceCodeFromHash(rec.hwidHashGlobal)
      : rec.hwidDisplay
        ? makeDeviceCodeFromHash(sha256Hex(`device:${rec.hwidDisplay.toLowerCase()}`))
        : null;

  return {
    key: rec.key,
    kind: rec.kind,
    createdAt: rec.createdAt,
    expiresAt: rec.expiresAt,
    revoked: rec.revoked,
    expired,
    note: rec.note,
    bindHwid: rec.bindHwid,
    hwidBound: Boolean(rec.hwidHash),
    deviceCode,
    hwidDisplay: rec.hwidDisplay || null,
    hwidSource: rec.hwidSource || null,
    hwidHashPrefix: rec.hwidHash ? rec.hwidHash.slice(0, 12) : null,
    hwidBoundAt: rec.hwidBoundAt || null,
    hwidMismatchCount: Number(rec.hwidMismatchCount || 0),
    lastMismatch: rec.lastMismatch || null,
    lastUsedAt: rec.lastUsedAt,
    useCount: rec.useCount,
    lastUsername: rec.lastUsername,
    users,
    activeUsersCount,
    totalPlayedMs,
    source: rec.source,
  };
}

// ---------------------------------------------------------------------------
// Rate Limiting (simple fixed-window per bucket)
// ---------------------------------------------------------------------------

const localRateBuckets = new Map<string, { count: number; resetAt: number }>();

export function checkMemoryRateLimit(
  bucket: string,
  limit: number,
  windowSec: number
): boolean {
  const now = Date.now();
  if (localRateBuckets.size > 5000) {
    for (const [k, v] of localRateBuckets.entries()) {
      if (now >= v.resetAt) localRateBuckets.delete(k);
    }
  }
  const cur = localRateBuckets.get(bucket);
  if (!cur || now >= cur.resetAt) {
    localRateBuckets.set(bucket, { count: 1, resetAt: now + windowSec * 1000 });
    return true;
  }
  cur.count += 1;
  return cur.count <= limit;
}

export async function checkRateLimit(
  bucket: string,
  limit: number,
  windowSec: number
): Promise<boolean> {
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const now = Date.now();
    const resetAt = now + windowSec * 1000;
    const rows = (await sql.query(
      `INSERT INTO hx_rate_limits (bucket, count, reset_at)
       VALUES ($1, 1, $2)
       ON CONFLICT (bucket) DO UPDATE
       SET count = CASE WHEN hx_rate_limits.reset_at <= $3 THEN 1 ELSE hx_rate_limits.count + 1 END,
           reset_at = CASE WHEN hx_rate_limits.reset_at <= $3 THEN $2 ELSE hx_rate_limits.reset_at END
       RETURNING count`,
      [bucket, resetAt, now]
    )) as Array<{ count: number }>;
    return Number(rows[0]?.count || 0) <= limit;
  }

  if (isRedisConfigured()) {
    const k = `${REDIS_RL_PREFIX}${bucket}`;
    const countRaw = await redisCommand<number>(['INCR', k]);
    const count = Number(countRaw || 0);
    if (count === 1) {
      await redisCommand(['EXPIRE', k, windowSec]);
    }
    return count <= limit;
  }

  return checkMemoryRateLimit(bucket, limit, windowSec);
}

// ---------------------------------------------------------------------------
// Stats helpers
// ---------------------------------------------------------------------------

async function incrStat(field: 'totalClaims' | 'totalVerifications' | 'totalPostbacks'): Promise<void> {
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    await sql.query(
      `INSERT INTO hx_meta (k, val) VALUES ($1, '1')
       ON CONFLICT (k) DO UPDATE
       SET val = ((CASE WHEN hx_meta.val ~ '^[0-9]+$' THEN hx_meta.val::bigint ELSE 0 END) + 1)::text`,
      [`stat:${field}`]
    );
    return;
  }
  if (isRedisConfigured()) {
    await redisCommand(['HINCRBY', REDIS_STATS_KEY, field, 1]);
    return;
  }
  const db = await readLocalDb();
  db.stats[field] += 1;
  await writeLocalDb(db);
}

async function getRawStats(): Promise<{
  totalClaims: number;
  totalVerifications: number;
  totalPostbacks: number;
}> {
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      `SELECT k, val FROM hx_meta WHERE k = ANY($1::text[])`,
      [['stat:totalClaims', 'stat:totalVerifications', 'stat:totalPostbacks']]
    )) as Array<{ k: string; val: string }>;
    const out = { totalClaims: 0, totalVerifications: 0, totalPostbacks: 0 };
    for (const row of rows) {
      const n = Number(row.val || 0);
      if (row.k === 'stat:totalClaims') out.totalClaims = n;
      if (row.k === 'stat:totalVerifications') out.totalVerifications = n;
      if (row.k === 'stat:totalPostbacks') out.totalPostbacks = n;
    }
    return out;
  }
  if (isRedisConfigured()) {
    const raw = await redisCommand<unknown>(['HGETALL', REDIS_STATS_KEY]);
    const out = { totalClaims: 0, totalVerifications: 0, totalPostbacks: 0 };
    if (Array.isArray(raw)) {
      for (let i = 0; i + 1 < raw.length; i += 2) {
        const k = String(raw[i]);
        const v = Number(raw[i + 1] || 0);
        if (k === 'totalClaims' || k === 'totalVerifications' || k === 'totalPostbacks') {
          out[k] = v;
        }
      }
    }
    return out;
  }
  const db = await readLocalDb();
  return db.stats;
}

// ---------------------------------------------------------------------------
// Key CRUD
// ---------------------------------------------------------------------------

function isRealDeviceId(raw: string): boolean {
  return Boolean(raw) && !/^uid-\d+$/i.test(raw);
}

function getHwidIndexKeys(rec: LicenseKeyRecord): string[] {
  const keys: string[] = [];
  if (rec.hwidHashGlobal && rec.hwidSource !== 'uid_fallback') {
    keys.push(`${REDIS_HWID_INDEX_PREFIX}${rec.hwidHashGlobal}`);
  }
  if (rec.clientIdHash) {
    keys.push(`${REDIS_CID_INDEX_PREFIX}${rec.clientIdHash}`);
  }
  return keys;
}

export async function removeKeyHwidIndex(
  rec: LicenseKeyRecord | null | undefined
): Promise<void> {
  if (!rec || !isRedisConfigured()) return;
  const idxKeys = getHwidIndexKeys(rec);
  if (idxKeys.length === 0) return;
  const currentVals = await redisPipeline<string | null>(
    idxKeys.map((k) => ['GET', k])
  );
  const delCmds: Array<[string, string]> = [];
  for (let i = 0; i < idxKeys.length; i++) {
    if (currentVals[i] === rec.key) {
      delCmds.push(['DEL', idxKeys[i]]);
    }
  }
  if (delCmds.length > 0) {
    await redisPipeline(delCmds);
  }
}

async function indexKeyHwids(rec: LicenseKeyRecord): Promise<void> {
  if (!isRedisConfigured()) return;
  const now = Date.now();
  const active = rec.bindHwid && !rec.revoked && (rec.expiresAt === null || now < rec.expiresAt);
  if (!active) {
    await removeKeyHwidIndex(rec);
    return;
  }
  const idxKeys = getHwidIndexKeys(rec);
  if (idxKeys.length === 0) return;
  const ttlSec =
    rec.expiresAt !== null
      ? Math.max(60, Math.ceil((rec.expiresAt - now) / 1000))
      : null;
  await redisPipeline(
    idxKeys.map((k) =>
      ttlSec !== null ? ['SET', k, rec.key, 'EX', ttlSec] : ['SET', k, rec.key]
    )
  );
}

function doesRecordMatchRealDevice(
  rec: LicenseKeyRecord,
  realHwid: string,
  realClientId: string,
  now: number
): boolean {
  if (
    rec.bindHwid !== true ||
    rec.revoked ||
    (rec.expiresAt !== null && now >= rec.expiresAt) ||
    !rec.hwidHash
  ) {
    return false;
  }
  const hwidGlobalHash = realHwid ? sha256Hex(`device:${realHwid.toLowerCase()}`) : null;
  const cidHash = realClientId ? sha256Hex(`cid:${realClientId.toLowerCase()}`) : null;
  const hwidAsCidHash = realHwid ? sha256Hex(`cid:${realHwid.toLowerCase()}`) : null;
  const cidAsGlobalHash = realClientId
    ? sha256Hex(`device:${realClientId.toLowerCase()}`)
    : null;

  if (
    rec.hwidHashGlobal &&
    ((hwidGlobalHash && safeEqual(rec.hwidHashGlobal, hwidGlobalHash)) ||
      (cidAsGlobalHash && safeEqual(rec.hwidHashGlobal, cidAsGlobalHash)))
  ) {
    return true;
  }
  if (
    rec.clientIdHash &&
    ((cidHash && safeEqual(rec.clientIdHash, cidHash)) ||
      (hwidAsCidHash && safeEqual(rec.clientIdHash, hwidAsCidHash)))
  ) {
    return true;
  }
  // Legacy per-key hash fallback for keys bound before hwidHashGlobal was stored
  const candidates = [realHwid, realClientId].filter(Boolean);
  for (const val of candidates) {
    const legacyExact = sha256Hex(`hwid:${rec.key}:${val}`);
    const legacyNorm = sha256Hex(`hwid:${rec.key}:${val.toLowerCase()}`);
    if (safeEqual(rec.hwidHash, legacyExact) || safeEqual(rec.hwidHash, legacyNorm)) {
      return true;
    }
  }
  return false;
}

function pickBestActiveRecord(
  cands: LicenseKeyRecord[],
  realHwid: string,
  realClientId: string,
  now: number
): LicenseKeyRecord | null {
  const matched = cands.filter((r) => doesRecordMatchRealDevice(r, realHwid, realClientId, now));
  if (matched.length === 0) return null;
  matched.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'vip' ? -1 : 1;
    const aPerm = a.expiresAt === null;
    const bPerm = b.expiresAt === null;
    if (aPerm !== bPerm) return aPerm ? -1 : 1;
    if (!aPerm && !bPerm && a.expiresAt !== b.expiresAt) {
      return (b.expiresAt as number) - (a.expiresAt as number);
    }
    return (b.lastUsedAt ?? b.createdAt) - (a.lastUsedAt ?? a.createdAt);
  });
  return matched[0] ?? null;
}

const negativeHwidCache = new Map<string, number>();

function getPgHwidGlobal(rec: LicenseKeyRecord): string | null {
  return rec.hwidHashGlobal && rec.hwidSource !== 'uid_fallback' ? rec.hwidHashGlobal : null;
}

async function findActiveKeyByHwid(
  cleanHwid: string,
  cleanClientId: string,
  now: number
): Promise<LicenseKeyRecord | null> {
  const realHwid = isRealDeviceId(cleanHwid) ? cleanHwid : '';
  const realClientId = isRealDeviceId(cleanClientId) ? cleanClientId : '';
  if (!realHwid && !realClientId) return null;

  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const globalHashes: string[] = [];
    const cidHashes: string[] = [];
    if (realHwid) {
      globalHashes.push(sha256Hex(`device:${realHwid.toLowerCase()}`));
      cidHashes.push(sha256Hex(`cid:${realHwid.toLowerCase()}`));
    }
    if (realClientId) {
      cidHashes.push(sha256Hex(`cid:${realClientId.toLowerCase()}`));
      globalHashes.push(sha256Hex(`device:${realClientId.toLowerCase()}`));
    }
    const rows = (await sql.query(
      `SELECT data FROM hx_keys
       WHERE bind_hwid = TRUE
         AND revoked = FALSE
         AND (expires_at IS NULL OR expires_at > $1)
         AND (hwid_hash_global = ANY($2::text[]) OR client_id_hash = ANY($3::text[]))`,
      [now, globalHashes, cidHashes]
    )) as Array<{ data: unknown }>;
    const fastCands: LicenseKeyRecord[] = [];
    for (const r of rows) {
      const parsed = parseJsonRow<LicenseKeyRecord>(r.data);
      if (parsed) fastCands.push(parsed);
    }
    const bestFast = pickBestActiveRecord(fastCands, realHwid, realClientId, now);
    if (bestFast) return bestFast;

    const legacyRows = (await sql.query(
      `SELECT data FROM hx_keys
       WHERE bind_hwid = TRUE
         AND revoked = FALSE
         AND hwid_hash_global IS NULL
         AND (expires_at IS NULL OR expires_at > $1)`,
      [now]
    )) as Array<{ data: unknown }>;
    const legacyCands: LicenseKeyRecord[] = [];
    for (const r of legacyRows) {
      const parsed = parseJsonRow<LicenseKeyRecord>(r.data);
      if (parsed) legacyCands.push(parsed);
    }
    return pickBestActiveRecord(legacyCands, realHwid, realClientId, now);
  }

  if (isRedisConfigured()) {
    const idxKeys: string[] = [];
    if (realHwid) {
      idxKeys.push(`${REDIS_HWID_INDEX_PREFIX}${sha256Hex(`device:${realHwid.toLowerCase()}`)}`);
      idxKeys.push(`${REDIS_CID_INDEX_PREFIX}${sha256Hex(`cid:${realHwid.toLowerCase()}`)}`);
    }
    if (realClientId) {
      idxKeys.push(`${REDIS_CID_INDEX_PREFIX}${sha256Hex(`cid:${realClientId.toLowerCase()}`)}`);
      idxKeys.push(`${REDIS_HWID_INDEX_PREFIX}${sha256Hex(`device:${realClientId.toLowerCase()}`)}`);
    }
    const uniqueIdx = Array.from(new Set(idxKeys));
    if (uniqueIdx.length > 0) {
      const keyStrs = await redisPipeline<string | null>(uniqueIdx.map((k) => ['GET', k]));
      const candidateKeys = Array.from(
        new Set(keyStrs.filter((k): k is string => typeof k === 'string' && k.length > 0))
      );
      if (candidateKeys.length > 0) {
        const raws = await redisPipeline<string | null>(
          candidateKeys.map((k) => ['GET', `${REDIS_KEY_PREFIX}${k}`])
        );
        const fastCands: LicenseKeyRecord[] = [];
        for (const raw of raws) {
          if (!raw) continue;
          try {
            fastCands.push(JSON.parse(raw) as LicenseKeyRecord);
          } catch {
            // ignore corrupt entry
          }
        }
        const bestFast = pickBestActiveRecord(fastCands, realHwid, realClientId, now);
        if (bestFast) return bestFast;
      }
    }

    const negKey = `${realHwid.toLowerCase()}|${realClientId.toLowerCase()}`;
    const negUntil = negativeHwidCache.get(negKey);
    if (negUntil && now < negUntil) {
      return null;
    }

    // Fallback scan for pre-existing keys or devices whose indexed key expired/revoked
    const members = (await redisCommand<string[]>(['SMEMBERS', REDIS_KEYS_SET])) || [];
    if (members.length === 0) {
      negativeHwidCache.set(negKey, now + 30_000);
      return null;
    }
    const allRaws = await redisPipeline<string | null>(
      members.map((k) => ['GET', `${REDIS_KEY_PREFIX}${k}`])
    );
    const allRecords: LicenseKeyRecord[] = [];
    for (const raw of allRaws) {
      if (!raw) continue;
      try {
        allRecords.push(JSON.parse(raw) as LicenseKeyRecord);
      } catch {
        // ignore corrupt entry
      }
    }
    const best = pickBestActiveRecord(allRecords, realHwid, realClientId, now);
    if (best) {
      await indexKeyHwids(best);
    } else {
      negativeHwidCache.set(negKey, now + 30_000);
    }
    return best;
  }

  const db = await readLocalDb();
  return pickBestActiveRecord(Object.values(db.keys), realHwid, realClientId, now);
}

export async function saveKeyRecord(
  rec: LicenseKeyRecord,
  opts?: { skipIndex?: boolean; skipSetAdd?: boolean }
): Promise<void> {
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    await sql.query(
      `INSERT INTO hx_keys (
         key_code, created_at, expires_at, revoked, bind_hwid,
         hwid_hash_global, client_id_hash, data
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
       ON CONFLICT (key_code) DO UPDATE SET
         expires_at = EXCLUDED.expires_at,
         revoked = EXCLUDED.revoked,
         bind_hwid = EXCLUDED.bind_hwid,
         hwid_hash_global = EXCLUDED.hwid_hash_global,
         client_id_hash = EXCLUDED.client_id_hash,
         data = EXCLUDED.data`,
      [
        rec.key,
        rec.createdAt,
        rec.expiresAt,
        Boolean(rec.revoked),
        Boolean(rec.bindHwid),
        getPgHwidGlobal(rec),
        rec.clientIdHash || null,
        JSON.stringify(rec),
      ]
    );
    return;
  }
  if (isRedisConfigured()) {
    if (!opts?.skipIndex) {
      negativeHwidCache.clear();
    }
    const rk = `${REDIS_KEY_PREFIX}${rec.key}`;
    if (opts?.skipSetAdd) {
      await redisCommand(['SET', rk, JSON.stringify(rec)]);
    } else {
      await redisPipeline([
        ['SET', rk, JSON.stringify(rec)],
        ['SADD', REDIS_KEYS_SET, rec.key],
      ]);
    }
    if (!opts?.skipIndex) {
      await indexKeyHwids(rec);
    }
    return;
  }
  const db = await readLocalDb();
  db.keys[rec.key] = rec;
  await writeLocalDb(db);
}

export async function getKeyRecord(keyRaw: string): Promise<LicenseKeyRecord | null> {
  const key = normalizeKey(keyRaw);
  if (!key) return null;
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      'SELECT data FROM hx_keys WHERE key_code = $1 LIMIT 1',
      [key]
    )) as Array<{ data: unknown }>;
    return rows.length > 0 ? parseJsonRow<LicenseKeyRecord>(rows[0].data) : null;
  }
  if (isRedisConfigured()) {
    const raw = await redisCommand<string | null>(['GET', `${REDIS_KEY_PREFIX}${key}`]);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as LicenseKeyRecord;
    } catch {
      return null;
    }
  }
  const db = await readLocalDb();
  return db.keys[key] ?? null;
}

export async function deleteKeyRecord(keyRaw: string): Promise<boolean> {
  const key = normalizeKey(keyRaw);
  if (!key) return false;
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      'DELETE FROM hx_keys WHERE key_code = $1 RETURNING key_code',
      [key]
    )) as Array<{ key_code: string }>;
    return rows.length > 0;
  }
  if (isRedisConfigured()) {
    const existing = await getKeyRecord(key);
    if (existing) {
      await removeKeyHwidIndex(existing);
    }
    const res = await redisPipeline([
      ['DEL', `${REDIS_KEY_PREFIX}${key}`],
      ['SREM', REDIS_KEYS_SET, key],
    ]);
    return Number(res[0] || 0) > 0;
  }
  const db = await readLocalDb();
  if (!db.keys[key]) return false;
  delete db.keys[key];
  await writeLocalDb(db);
  return true;
}

export async function createLicenseKey(opts: {
  kind: KeyKind;
  ttlHours: number | null;
  note?: string;
  bindHwid?: boolean;
  source: 'lootlabs' | 'admin' | 'dev' | 'sociabuzz';
  ownerDiscordId?: string | null;
}): Promise<LicenseKeyRecord> {
  const prefix = opts.kind === 'vip' ? 'PREM' : 'HX2';
  let key = generateKeyString(prefix);
  for (let i = 0; i < 5; i++) {
    const exists = await getKeyRecord(key);
    if (!exists) break;
    key = generateKeyString(prefix);
  }
  const now = Date.now();
  const expiresAt = opts.ttlHours === null ? null : now + Math.round(opts.ttlHours * 3600 * 1000);
  const ownerDiscordId = opts.ownerDiscordId ? String(opts.ownerDiscordId).trim().slice(0, 40) : null;
  const rec: LicenseKeyRecord = {
    key,
    kind: opts.kind,
    createdAt: now,
    expiresAt,
    revoked: false,
    note: (opts.note || '').trim().slice(0, 120),
    bindHwid: opts.bindHwid ?? true,
    hwidHash: null,
    ownerDiscordId,
    lastUsedAt: null,
    useCount: 0,
    lastUsername: null,
    source: opts.source,
  };
  await saveKeyRecord(rec);
  return rec;
}

export async function listAllKeysAndStats(): Promise<{ keys: PublicKeyView[]; stats: KeyStats }> {
  const now = Date.now();
  let records: LicenseKeyRecord[] = [];
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      'SELECT data FROM hx_keys ORDER BY created_at DESC'
    )) as Array<{ data: unknown }>;
    for (const row of rows) {
      const parsed = parseJsonRow<LicenseKeyRecord>(row.data);
      if (parsed) records.push(parsed);
    }
  } else if (isRedisConfigured()) {
    const members = (await redisCommand<string[]>(['SMEMBERS', REDIS_KEYS_SET])) || [];
    if (members.length > 0) {
      const raws = await redisPipeline<string | null>(
        members.map((k) => ['GET', `${REDIS_KEY_PREFIX}${k}`])
      );
      for (const raw of raws) {
        if (!raw) continue;
        try {
          records.push(JSON.parse(raw) as LicenseKeyRecord);
        } catch {
          // ignore corrupt entry
        }
      }
    }
  } else {
    const db = await readLocalDb();
    records = Object.values(db.keys);
  }

  records.sort((a, b) => b.createdAt - a.createdAt);
  const views = records.map((r) => toPublicView(r, now));
  const rawStats = await getRawStats();

  let activeFreeKeys = 0;
  let activeVipKeys = 0;
  let expiredKeys = 0;
  let revokedKeys = 0;
  let activeUsersNow = 0;
  for (const v of views) {
    activeUsersNow += v.activeUsersCount;
    if (v.revoked) {
      revokedKeys += 1;
    } else if (v.expired) {
      expiredKeys += 1;
    } else if (v.kind === 'vip') {
      activeVipKeys += 1;
    } else {
      activeFreeKeys += 1;
    }
  }

  return {
    keys: views,
    stats: {
      totalKeys: views.length,
      activeFreeKeys,
      activeVipKeys,
      expiredKeys,
      revokedKeys,
      totalClaims: rawStats.totalClaims,
      totalVerifications: rawStats.totalVerifications,
      totalPostbacks: rawStats.totalPostbacks,
      activeUsersNow,
    },
  };
}

// ---------------------------------------------------------------------------
// Challenge Sessions (LootLabs anti-bypass flow)
// ---------------------------------------------------------------------------

export async function createChallenge(
  ip: string,
  mode: 'lootlabs' | 'dev'
): Promise<KeyChallengeRecord> {
  const sid = crypto.randomBytes(16).toString('hex');
  const now = Date.now();
  const ttlHours = getDefaultTtlHours();
  const claimToken = hmacHex(`claim:${sid}:${now}`).slice(0, 32);
  const rec: KeyChallengeRecord = {
    sid,
    createdAt: now,
    expiresAt: now + CHALLENGE_TTL_MS,
    ipHash: sha256Hex(`ip:${ip}`),
    claimToken,
    verifiedByPostback: false,
    postbackAt: null,
    claimedKey: null,
    claimedAt: null,
    ttlHours,
    mode,
  };

  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    await sql.transaction([
      sql.query('DELETE FROM hx_challenges WHERE expires_at < $1', [now - 60_000]),
      sql.query(
        `INSERT INTO hx_challenges (sid, expires_at, data)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (sid) DO UPDATE SET expires_at = EXCLUDED.expires_at, data = EXCLUDED.data`,
        [sid, rec.expiresAt, JSON.stringify(rec)]
      ),
    ]);
  } else if (isRedisConfigured()) {
    await redisCommand([
      'SET',
      `${REDIS_SID_PREFIX}${sid}`,
      JSON.stringify(rec),
      'EX',
      Math.ceil(CHALLENGE_TTL_MS / 1000) + 60,
    ]);
  } else {
    const db = await readLocalDb();
    db.challenges[sid] = rec;
    await writeLocalDb(db);
  }
  return rec;
}

export async function getChallenge(sid: string): Promise<KeyChallengeRecord | null> {
  const clean = sid.trim();
  if (!/^[a-f0-9]{16,64}$/i.test(clean)) return null;
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      'SELECT data FROM hx_challenges WHERE sid = $1 LIMIT 1',
      [clean]
    )) as Array<{ data: unknown }>;
    return rows.length > 0 ? parseJsonRow<KeyChallengeRecord>(rows[0].data) : null;
  }
  if (isRedisConfigured()) {
    const raw = await redisCommand<string | null>(['GET', `${REDIS_SID_PREFIX}${clean}`]);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as KeyChallengeRecord;
    } catch {
      return null;
    }
  }
  const db = await readLocalDb();
  return db.challenges[clean] ?? null;
}

async function saveChallenge(rec: KeyChallengeRecord): Promise<void> {
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    await sql.query(
      `INSERT INTO hx_challenges (sid, expires_at, data)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (sid) DO UPDATE SET expires_at = EXCLUDED.expires_at, data = EXCLUDED.data`,
      [rec.sid, rec.expiresAt, JSON.stringify(rec)]
    );
    return;
  }
  const remainingSec = Math.max(60, Math.ceil((rec.expiresAt - Date.now()) / 1000) + 60);
  if (isRedisConfigured()) {
    await redisCommand(['SET', `${REDIS_SID_PREFIX}${rec.sid}`, JSON.stringify(rec), 'EX', remainingSec]);
    return;
  }
  const db = await readLocalDb();
  db.challenges[rec.sid] = rec;
  await writeLocalDb(db);
}

let localLastPostbackDebug: string | null = null;

export async function recordPostbackDebug(summary: string): Promise<void> {
  const clean = summary.slice(0, 240);
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    await sql.query(
      `INSERT INTO hx_meta (k, val) VALUES ('last_postback', $1)
       ON CONFLICT (k) DO UPDATE SET val = EXCLUDED.val`,
      [clean]
    ).catch(() => undefined);
    return;
  }
  if (isRedisConfigured()) {
    await redisCommand(['SET', REDIS_LAST_POSTBACK_KEY, clean, 'EX', 86400]).catch(() => undefined);
    return;
  }
  localLastPostbackDebug = clean;
}

export async function getPostbackDebug(): Promise<string | null> {
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql
      .query(`SELECT val FROM hx_meta WHERE k = 'last_postback' LIMIT 1`)
      .catch(() => [])) as Array<{ val: string }>;
    return rows[0]?.val || null;
  }
  if (isRedisConfigured()) {
    const val = await redisCommand<string | null>(['GET', REDIS_LAST_POSTBACK_KEY]).catch(() => null);
    return val || null;
  }
  return localLastPostbackDebug;
}

export async function markChallengePostbackVerified(sid: string): Promise<boolean> {
  const rec = await getChallenge(sid);
  if (!rec) return false;
  if (Date.now() > rec.expiresAt) return false;
  if (!rec.verifiedByPostback) {
    rec.verifiedByPostback = true;
    rec.postbackAt = Date.now();
    await saveChallenge(rec);
    await incrStat('totalPostbacks');
  }
  return true;
}

export async function claimChallengeKey(opts: {
  sid: string;
  token: string;
  ip: string;
}): Promise<
  | { ok: true; key: string; expiresAt: number | null; alreadyClaimed: boolean }
  | { ok: false; status: number; error: string }
> {
  const rec = await getChallenge(opts.sid);
  if (!rec) {
    return { ok: false, status: 404, error: 'Session tidak ditemukan atau sudah kedaluwarsa.' };
  }
  if (Date.now() > rec.expiresAt) {
    return { ok: false, status: 410, error: 'Session sudah kedaluwarsa. Silakan ulangi Get Key.' };
  }
  if (!opts.token || !safeEqual(opts.token.trim(), rec.claimToken)) {
    return { ok: false, status: 403, error: 'Token klaim tidak valid.' };
  }

  // Return already-issued key for idempotent refresh of the claim page
  if (rec.claimedKey) {
    const existing = await getKeyRecord(rec.claimedKey);
    if (existing) {
      return {
        ok: true,
        key: existing.key,
        expiresAt: existing.expiresAt,
        alreadyClaimed: true,
      };
    }
  }

  // Anti-bypass check: require LootLabs postback when enabled
  if (rec.mode === 'lootlabs') {
    if (isRequirePostback() && !rec.verifiedByPostback) {
      return {
        ok: false,
        status: 403,
        error: 'Verifikasi LootLabs belum diterima server. Selesaikan task LootLabs terlebih dahulu lalu refresh.',
      };
    }
    if (!rec.verifiedByPostback && Date.now() - rec.createdAt < MIN_CLAIM_ELAPSED_MS_NO_POSTBACK) {
      return {
        ok: false,
        status: 403,
        error: 'Terlalu cepat! Selesaikan task LootLabs terlebih dahulu.',
      };
    }
  }

  const created = await createLicenseKey({
    kind: 'free',
    ttlHours: rec.ttlHours,
    note: rec.mode === 'lootlabs' ? 'LootLabs Free Key' : 'Dev Test Key',
    bindHwid: true,
    source: rec.mode,
  });

  rec.claimedKey = created.key;
  rec.claimedAt = Date.now();
  await saveChallenge(rec);
  await incrStat('totalClaims');

  return {
    ok: true,
    key: created.key,
    expiresAt: created.expiresAt,
    alreadyClaimed: false,
  };
}

// ---------------------------------------------------------------------------
// Key Verification (called by Roblox Luau loader)
// ---------------------------------------------------------------------------

export async function verifyLicenseKey(opts: {
  key: string;
  hwid: string;
  clientId?: string;
  hwidSource?: string;
  username?: string;
  userId?: number | null;
  heartbeat?: boolean;
  offline?: boolean;
}): Promise<VerifyKeyResult> {
  const key = normalizeKey(opts.key || '');
  const cleanHwid = normalizeHwidInput(opts.hwid);
  const cleanClientId = normalizeHwidInput(opts.clientId);
  const now = Date.now();

  let rec: LicenseKeyRecord | null = null;
  let recoveredByHwid = false;

  if (!key) {
    if (!isRealDeviceId(cleanHwid) && !isRealDeviceId(cleanClientId)) {
      return {
        valid: false,
        reason: 'hwid_required',
        message: 'Could not read device HWID. Please enter your key.',
      };
    }
    rec = await findActiveKeyByHwid(cleanHwid, cleanClientId, now);
    if (!rec) {
      return {
        valid: false,
        reason: 'hwid_not_found',
        message: 'No active key registered for this HWID. Please enter or get a new key.',
      };
    }
    recoveredByHwid = true;
  } else {
    rec = await getKeyRecord(key);
    if (!rec) {
      return { valid: false, reason: 'not_found', message: 'Invalid key. Please get a new key.' };
    }

    if (rec.revoked) {
      return { valid: false, reason: 'revoked', message: 'This key has been revoked.' };
    }

    if (rec.expiresAt !== null && now >= rec.expiresAt) {
      return { valid: false, reason: 'expired', message: 'Key expired. Please get a new key.' };
    }
  }

  const primaryId =
    (recoveredByHwid
      ? isRealDeviceId(cleanHwid)
        ? cleanHwid
        : cleanClientId
      : cleanHwid) || cleanClientId;
  const effectiveHwidSource =
    primaryId === cleanHwid && cleanHwid ? opts.hwidSource : 'client_id';
  const hwidSource = primaryId
    ? detectHwidSource(primaryId, effectiveHwidSource)
    : null;

  const legacyHash = primaryId ? sha256Hex(`hwid:${rec.key}:${primaryId}`) : null;
  const normHash = primaryId ? sha256Hex(`hwid:${rec.key}:${primaryId.toLowerCase()}`) : null;
  const globalHash = primaryId ? sha256Hex(`device:${primaryId.toLowerCase()}`) : null;
  const incomingClientIdHash = cleanClientId
    ? sha256Hex(`cid:${cleanClientId.toLowerCase()}`)
    : null;
  const hwidAsClientIdHash = cleanHwid ? sha256Hex(`cid:${cleanHwid.toLowerCase()}`) : null;
  const clientIdAsGlobalHash = cleanClientId ? sha256Hex(`device:${cleanClientId.toLowerCase()}`) : null;
  const hwidHashPrefix = normHash ? normHash.slice(0, 12) : null;
  const cleanUsername = (opts.username || '').trim().slice(0, 40);
  let indexChanged = false;
  let forcePersist = !opts.heartbeat || Boolean(opts.offline);

  if (rec.bindHwid) {
    if (!primaryId || !normHash || !legacyHash || !globalHash) {
      return {
        valid: false,
        reason: 'hwid_required',
        message: 'Could not read device HWID from executor.',
      };
    }

    if (!rec.hwidHash) {
      // First device bind
      rec.hwidHash = normHash;
      rec.hwidHashGlobal = globalHash;
      rec.clientIdHash = incomingClientIdHash;
      rec.hwidDisplay = primaryId;
      rec.hwidSource = hwidSource;
      rec.hwidBoundAt = now;
      indexChanged = true;
      forcePersist = true;
    } else {
      const exactLegacyMatch = safeEqual(rec.hwidHash, legacyHash);
      const exactNormMatch = safeEqual(rec.hwidHash, normHash);
      const globalMatch = Boolean(rec.hwidHashGlobal && safeEqual(rec.hwidHashGlobal, globalHash));
      const clientIdMatch = Boolean(
        rec.clientIdHash &&
          ((incomingClientIdHash && safeEqual(rec.clientIdHash, incomingClientIdHash)) ||
            (hwidAsClientIdHash && safeEqual(rec.clientIdHash, hwidAsClientIdHash)))
      );
      const crossClientMatch = Boolean(
        rec.hwidHashGlobal &&
          clientIdAsGlobalHash &&
          safeEqual(rec.hwidHashGlobal, clientIdAsGlobalHash)
      );

      if (!exactLegacyMatch && !exactNormMatch && !globalMatch && !clientIdMatch && !crossClientMatch) {
        if (!opts.offline) {
          rec.hwidMismatchCount = (rec.hwidMismatchCount || 0) + 1;
          rec.lastMismatch = {
            username: cleanUsername || null,
            hwidDisplay: primaryId,
            hwidSource,
            hwidHashPrefix: normHash.slice(0, 12),
            at: now,
          };
          await saveKeyRecord(rec, { skipIndex: true, skipSetAdd: true });
        }
        return {
          valid: false,
          reason: 'hwid_mismatch',
          message: 'This key is already bound to another device (HWID mismatch).',
        };
      }

      // If matched via fallback clientId after PC restart / gethwid rotation, refresh primary HWID
      if ((clientIdMatch || crossClientMatch) && !exactLegacyMatch && !exactNormMatch && !globalMatch) {
        rec.hwidHash = normHash;
        rec.hwidHashGlobal = globalHash;
        rec.hwidDisplay = primaryId;
        rec.hwidSource = hwidSource;
        indexChanged = true;
        forcePersist = true;
      }

      // Backfill metadata for keys bound before dual-signal HWID tracking existed
      if (!rec.hwidHashGlobal) {
        rec.hwidHashGlobal = globalHash;
        indexChanged = true;
        forcePersist = true;
      }
      if (!rec.clientIdHash && incomingClientIdHash) {
        rec.clientIdHash = incomingClientIdHash;
        indexChanged = true;
        forcePersist = true;
      }
      if (!rec.hwidDisplay) {
        rec.hwidDisplay = primaryId;
        rec.hwidSource = hwidSource;
        forcePersist = true;
      }
      if (!rec.hwidBoundAt) {
        rec.hwidBoundAt = rec.lastUsedAt || now;
        forcePersist = true;
      }
    }
  } else if (primaryId && !opts.offline) {
    if (rec.hwidDisplay !== primaryId || rec.hwidHashGlobal !== globalHash) {
      forcePersist = true;
    }
    rec.hwidDisplay = primaryId;
    rec.hwidSource = hwidSource;
    rec.hwidHashGlobal = globalHash;
    if (incomingClientIdHash) rec.clientIdHash = incomingClientIdHash;
  }

  const validUserId =
    typeof opts.userId === 'number' && Number.isFinite(opts.userId) && opts.userId > 0
      ? Math.floor(opts.userId)
      : null;

  if (!rec.users || typeof rec.users !== 'object') {
    rec.users = {};
    if (rec.lastUsername) {
      const legacyKey = rec.lastUsername.trim().toLowerCase();
      if (legacyKey) {
        rec.users[legacyKey] = {
          username: rec.lastUsername,
          userId: null,
          firstSeenAt: rec.lastUsedAt ?? rec.createdAt,
          lastSeenAt: rec.lastUsedAt ?? rec.createdAt,
          useCount: rec.useCount || 1,
        };
      }
    }
  }

  let shouldPersistHeartbeat = forcePersist;
  if (cleanUsername) {
    const userKey = cleanUsername.toLowerCase();
    const prevUser: KeyUserUsage | undefined = rec.users[userKey];
    if (opts.offline) {
      if (prevUser) {
        prevUser.offline = true;
        shouldPersistHeartbeat = true;
      }
    } else if (prevUser) {
      const prevSeen = prevUser.lastSeenAt || prevUser.firstSeenAt || now;
      const deltaMs = now - prevSeen;
      if (prevUser.offline || deltaMs >= HEARTBEAT_PERSIST_INTERVAL_MS) {
        shouldPersistHeartbeat = true;
      }
      const basePlayed =
        typeof prevUser.playedMs === 'number' && Number.isFinite(prevUser.playedMs)
          ? prevUser.playedMs
          : Math.max(0, prevSeen - (prevUser.firstSeenAt || prevSeen));
      if (!prevUser.offline && deltaMs > 0 && deltaMs <= ACTIVE_USER_WINDOW_MS * 2.5) {
        prevUser.playedMs = basePlayed + deltaMs;
      } else {
        prevUser.playedMs = basePlayed;
      }
      prevUser.username = cleanUsername;
      if (validUserId !== null) prevUser.userId = validUserId;
      prevUser.lastSeenAt = now;
      prevUser.offline = false;
      if (cleanHwid) {
        prevUser.hwidDisplay = cleanHwid;
        prevUser.hwidSource = hwidSource;
        prevUser.hwidHashPrefix = hwidHashPrefix;
      }
      if (!opts.heartbeat) {
        prevUser.useCount = (prevUser.useCount || 0) + 1;
      }
    } else {
      shouldPersistHeartbeat = true;
      rec.users[userKey] = {
        username: cleanUsername,
        userId: validUserId,
        firstSeenAt: now,
        lastSeenAt: now,
        useCount: 1,
        playedMs: 0,
        offline: false,
        hwidDisplay: cleanHwid || null,
        hwidSource,
        hwidHashPrefix,
      };
    }

    const keysList = Object.keys(rec.users);
    if (keysList.length > MAX_STORED_USERS_PER_KEY) {
      const sorted = Object.entries(rec.users)
        .sort((a, b) => (b[1].lastSeenAt || 0) - (a[1].lastSeenAt || 0))
        .slice(0, MAX_STORED_USERS_PER_KEY);
      rec.users = Object.fromEntries(sorted);
    }

    if (!opts.offline) {
      rec.lastUsername = cleanUsername;
    }
  } else if (!opts.offline && (!rec.lastUsedAt || now - rec.lastUsedAt >= HEARTBEAT_PERSIST_INTERVAL_MS)) {
    shouldPersistHeartbeat = true;
  }

  if (!opts.offline) {
    rec.lastUsedAt = now;
    if (!opts.heartbeat) {
      rec.useCount = (rec.useCount || 0) + 1;
      await incrStat('totalVerifications');
      shouldPersistHeartbeat = true;
    }
  }
  if (shouldPersistHeartbeat) {
    await saveKeyRecord(rec, {
      skipIndex: !indexChanged,
      skipSetAdd: Boolean(opts.heartbeat && !indexChanged),
    });
  }

  return {
    valid: true,
    key: rec.key,
    recoveredByHwid: recoveredByHwid || undefined,
    message: recoveredByHwid
      ? rec.kind === 'vip'
        ? 'Premium HWID verified!'
        : 'Active HWID verified!'
      : rec.kind === 'vip'
        ? 'Premium key verified!'
        : 'Key verified!',
    type: rec.kind,
    expiresAt: rec.expiresAt,
    remainingSec: rec.expiresAt === null ? null : Math.max(0, Math.floor((rec.expiresAt - now) / 1000)),
    note: rec.note || undefined,
  };
}

function formatAddedDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return `${Math.max(1, mins)}m`;
}

function matchesDeviceBinding(
  rec: LicenseKeyRecord,
  cleanHwid: string,
  cleanClientId: string
): boolean {
  if (!rec.bindHwid || !rec.hwidHash) {
    return true;
  }
  const primaryId = cleanHwid || cleanClientId;
  if (!primaryId) {
    return false;
  }
  const legacyHash = sha256Hex(`hwid:${rec.key}:${primaryId}`);
  const normHash = sha256Hex(`hwid:${rec.key}:${primaryId.toLowerCase()}`);
  const globalHash = sha256Hex(`device:${primaryId.toLowerCase()}`);
  const incomingClientIdHash = cleanClientId
    ? sha256Hex(`cid:${cleanClientId.toLowerCase()}`)
    : null;
  const hwidAsClientIdHash = cleanHwid ? sha256Hex(`cid:${cleanHwid.toLowerCase()}`) : null;
  const clientIdAsGlobalHash = cleanClientId
    ? sha256Hex(`device:${cleanClientId.toLowerCase()}`)
    : null;

  const exactLegacyMatch = safeEqual(rec.hwidHash, legacyHash);
  const exactNormMatch = safeEqual(rec.hwidHash, normHash);
  const globalMatch = Boolean(rec.hwidHashGlobal && safeEqual(rec.hwidHashGlobal, globalHash));
  const clientIdMatch = Boolean(
    rec.clientIdHash &&
      ((incomingClientIdHash && safeEqual(rec.clientIdHash, incomingClientIdHash)) ||
        (hwidAsClientIdHash && safeEqual(rec.clientIdHash, hwidAsClientIdHash)))
  );
  const crossClientMatch = Boolean(
    rec.hwidHashGlobal &&
      clientIdAsGlobalHash &&
      safeEqual(rec.hwidHashGlobal, clientIdAsGlobalHash)
  );
  return exactLegacyMatch || exactNormMatch || globalMatch || clientIdMatch || crossClientMatch;
}

export async function redeemLicenseKey(opts: {
  key: string;
  currentKey?: string;
  hwid: string;
  clientId?: string;
  hwidSource?: string;
  username?: string;
  userId?: number | null;
}): Promise<VerifyKeyResult> {
  const newKey = normalizeKey(opts.key || '');
  const currentKey = normalizeKey(opts.currentKey || '');
  const cleanHwid = normalizeHwidInput(opts.hwid);
  const cleanClientId = normalizeHwidInput(opts.clientId);
  const now = Date.now();

  if (!newKey) {
    return {
      valid: false,
      reason: 'missing_key',
      message: 'Please enter a key first.',
    };
  }

  if (currentKey && newKey === currentKey) {
    return {
      valid: false,
      reason: 'same_key',
      message: 'This key is already your active key.',
    };
  }

  const newRec = await getKeyRecord(newKey);
  if (!newRec) {
    return { valid: false, reason: 'not_found', message: 'Invalid key. Please get a new key.' };
  }
  if (newRec.revoked) {
    return { valid: false, reason: 'revoked', message: 'This key has been revoked or already redeemed.' };
  }
  if (newRec.expiresAt !== null && now >= newRec.expiresAt) {
    return { valid: false, reason: 'expired', message: 'Key expired. Please get a new key.' };
  }

  let currentRec: LicenseKeyRecord | null = null;
  if (currentKey) {
    const candidate = await getKeyRecord(currentKey);
    if (
      candidate &&
      !candidate.revoked &&
      (candidate.expiresAt === null || now < candidate.expiresAt) &&
      matchesDeviceBinding(candidate, cleanHwid, cleanClientId)
    ) {
      currentRec = candidate;
    }
  }

  // Case A — Active Premium user stacking/extending another Premium key
  if (currentRec && currentRec.kind === 'vip') {
    if (newRec.kind !== 'vip') {
      return {
        valid: false,
        reason: 'downgrade_blocked',
        message: 'You already have an active Premium key. Enter a Premium key to extend duration.',
      };
    }
    if (currentRec.expiresAt === null) {
      return {
        valid: false,
        reason: 'already_permanent',
        message: 'Your current Premium key is already Permanent! No need to extend.',
      };
    }
    if (!matchesDeviceBinding(newRec, cleanHwid, cleanClientId)) {
      return {
        valid: false,
        reason: 'hwid_mismatch',
        message: 'This key is already bound to another device (HWID mismatch).',
      };
    }

    if (newRec.expiresAt === null) {
      currentRec.expiresAt = null;
      currentRec.lastUsedAt = now;
      newRec.revoked = true;
      newRec.note = [newRec.note, `Merged (Permanent) into ${currentRec.key}`]
        .filter(Boolean)
        .join(' | ')
        .slice(0, 120);
      await removeKeyHwidIndex(newRec);
      await saveKeyRecord(newRec, { skipIndex: true });
      await saveKeyRecord(currentRec);
      return {
        valid: true,
        extended: true,
        addedSec: null,
        key: currentRec.key,
        type: 'vip',
        expiresAt: null,
        remainingSec: null,
        message: 'Upgraded to Permanent Premium!',
        note: currentRec.note || undefined,
      };
    }

    const addMs = Math.max(0, newRec.expiresAt - now);
    currentRec.expiresAt = Math.max(now, currentRec.expiresAt) + addMs;
    currentRec.lastUsedAt = now;
    newRec.revoked = true;
    newRec.note = [newRec.note, `Stacked into ${currentRec.key}`]
      .filter(Boolean)
      .join(' | ')
      .slice(0, 120);
    await removeKeyHwidIndex(newRec);
    await saveKeyRecord(newRec, { skipIndex: true });
    await saveKeyRecord(currentRec);

    const addedSec = Math.floor(addMs / 1000);
    const remSec = Math.max(0, Math.floor((currentRec.expiresAt - now) / 1000));
    return {
      valid: true,
      extended: true,
      addedSec,
      key: currentRec.key,
      type: 'vip',
      expiresAt: currentRec.expiresAt,
      remainingSec: remSec,
      message: `Premium extended! Added +${formatAddedDuration(addedSec)} (total ${formatAddedDuration(remSec)} left).`,
      note: currentRec.note || undefined,
    };
  }

  // Case B — Active Free Tier user trying to redeem another Free key before expiration
  if (currentRec && currentRec.kind === 'free' && newRec.kind === 'free') {
    return {
      valid: false,
      reason: 'free_still_active',
      message:
        'Free Tier cannot extend time. Please redeem a new Free key after your current key expires (or enter a Premium key to upgrade).',
    };
  }

  // Case C — Free -> Premium upgrade (or no active currentKey / expired Free key)
  return verifyLicenseKey({
    key: newKey,
    hwid: cleanHwid,
    clientId: cleanClientId || undefined,
    hwidSource: opts.hwidSource,
    username: opts.username,
    userId: opts.userId,
  });
}

export function maskKeyCode(key: string): string {
  const norm = normalizeKey(key);
  const parts = norm.split('-');
  if (parts.length >= 3) {
    return `${parts[0]}-****-${parts[parts.length - 1]}`;
  }
  if (norm.length <= 8) return norm;
  return `${norm.slice(0, 4)}-****-${norm.slice(-4)}`;
}

export async function getDiscordHwidResetCooldown(discordUserId: string): Promise<{
  onCooldown: boolean;
  lastResetAt: number | null;
  nextResetAt: number | null;
  remainingMs: number;
}> {
  const cleanId = String(discordUserId || '').trim().slice(0, 40);
  if (!cleanId) {
    return { onCooldown: false, lastResetAt: null, nextResetAt: null, remainingMs: 0 };
  }

  let lastResetAt: number | null = null;
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      'SELECT val FROM hx_meta WHERE k = $1 LIMIT 1',
      [`hwid_reset_cd:${cleanId}`]
    )) as Array<{ val: string }>;
    if (rows.length > 0) {
      const n = Number(rows[0].val);
      if (Number.isFinite(n) && n > 0) lastResetAt = n;
    }
  } else if (isRedisConfigured()) {
    const raw = await redisCommand<string | null>(['GET', `${REDIS_HWID_RESET_CD_PREFIX}${cleanId}`]);
    if (raw) {
      const n = Number(raw);
      if (Number.isFinite(n) && n > 0) lastResetAt = n;
    }
  } else {
    const db = await readLocalDb();
    const n = Number(db.hwidResetCooldowns?.[cleanId] || 0);
    if (Number.isFinite(n) && n > 0) lastResetAt = n;
  }

  if (!lastResetAt) {
    return { onCooldown: false, lastResetAt: null, nextResetAt: null, remainingMs: 0 };
  }
  const now = Date.now();
  const nextResetAt = lastResetAt + HWID_RESET_COOLDOWN_MS;
  const remainingMs = Math.max(0, nextResetAt - now);
  return {
    onCooldown: remainingMs > 0,
    lastResetAt,
    nextResetAt: remainingMs > 0 ? nextResetAt : null,
    remainingMs,
  };
}

export async function setDiscordHwidResetCooldown(discordUserId: string, atMs: number): Promise<void> {
  const cleanId = String(discordUserId || '').trim().slice(0, 40);
  if (!cleanId) return;
  const ts = Math.round(Number(atMs) || Date.now());
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    await sql.query(
      `INSERT INTO hx_meta (k, val) VALUES ($1, $2)
       ON CONFLICT (k) DO UPDATE SET val = EXCLUDED.val`,
      [`hwid_reset_cd:${cleanId}`, String(ts)]
    );
    return;
  }
  if (isRedisConfigured()) {
    await redisCommand([
      'SET',
      `${REDIS_HWID_RESET_CD_PREFIX}${cleanId}`,
      String(ts),
      'EX',
      Math.floor(HWID_RESET_COOLDOWN_MS / 1000),
    ]);
    return;
  }
  const db = await readLocalDb();
  if (!db.hwidResetCooldowns) db.hwidResetCooldowns = {};
  db.hwidResetCooldowns[cleanId] = ts;
  await writeLocalDb(db);
}

export async function resetPremiumKeyHwidSelfService(opts: {
  key: string;
  discordUserId: string;
  discordUsername?: string;
}): Promise<{
  ok: boolean;
  reason?:
    | 'missing_fields'
    | 'not_found'
    | 'not_premium'
    | 'revoked'
    | 'expired'
    | 'key_owned_by_other'
    | 'cooldown'
    | 'not_bound';
  keyMasked?: string;
  nextResetAt?: number | null;
  remainingMs?: number;
  resetCount?: number;
}> {
  const cleanUserId = String(opts.discordUserId || '').trim().slice(0, 40);
  const cleanKey = normalizeKey(opts.key || '');
  if (!cleanUserId || !cleanKey) {
    return { ok: false, reason: 'missing_fields' };
  }

  const userCd = await getDiscordHwidResetCooldown(cleanUserId);
  if (userCd.onCooldown) {
    return {
      ok: false,
      reason: 'cooldown',
      nextResetAt: userCd.nextResetAt,
      remainingMs: userCd.remainingMs,
    };
  }

  const rec = await getKeyRecord(cleanKey);
  if (!rec) {
    return { ok: false, reason: 'not_found' };
  }
  if (rec.kind !== 'vip') {
    return { ok: false, reason: 'not_premium' };
  }
  if (rec.revoked) {
    return { ok: false, reason: 'revoked' };
  }
  const now = Date.now();
  if (rec.expiresAt !== null && now > rec.expiresAt) {
    return { ok: false, reason: 'expired' };
  }
  if (rec.ownerDiscordId && rec.ownerDiscordId !== cleanUserId) {
    return { ok: false, reason: 'key_owned_by_other' };
  }
  if (rec.lastHwidResetAt && now - rec.lastHwidResetAt < HWID_RESET_COOLDOWN_MS) {
    const nextResetAt = rec.lastHwidResetAt + HWID_RESET_COOLDOWN_MS;
    return {
      ok: false,
      reason: 'cooldown',
      nextResetAt,
      remainingMs: Math.max(0, nextResetAt - now),
    };
  }
  if (!rec.hwidHash && !rec.hwidHashGlobal && !rec.clientIdHash) {
    return { ok: false, reason: 'not_bound' };
  }

  await removeKeyHwidIndex(rec);
  rec.hwidHash = null;
  rec.hwidHashGlobal = null;
  rec.clientIdHash = null;
  rec.hwidDisplay = null;
  rec.hwidSource = null;
  rec.hwidBoundAt = null;
  rec.hwidMismatchCount = 0;
  rec.lastMismatch = null;
  rec.lastHwidResetAt = now;
  rec.hwidResetCount = (rec.hwidResetCount || 0) + 1;
  rec.ownerDiscordId = rec.ownerDiscordId || cleanUserId;

  await saveKeyRecord(rec);
  await setDiscordHwidResetCooldown(cleanUserId, now);

  return {
    ok: true,
    keyMasked: maskKeyCode(rec.key),
    nextResetAt: now + HWID_RESET_COOLDOWN_MS,
    remainingMs: HWID_RESET_COOLDOWN_MS,
    resetCount: rec.hwidResetCount,
  };
}

export async function findKeysByOwnerDiscordId(
  discordUserId: string
): Promise<LicenseKeyRecord[]> {
  const cleanId = String(discordUserId || '').trim().slice(0, 40);
  if (!cleanId) return [];

  let records: LicenseKeyRecord[] = [];
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      `SELECT data FROM hx_keys WHERE data->>'ownerDiscordId' = $1 ORDER BY created_at DESC`,
      [cleanId]
    )) as Array<{ data: unknown }>;
    for (const row of rows) {
      const parsed = parseJsonRow<LicenseKeyRecord>(row.data);
      if (parsed) records.push(parsed);
    }
  } else if (isRedisConfigured()) {
    const members = (await redisCommand<string[]>(['SMEMBERS', REDIS_KEYS_SET])) || [];
    if (members.length > 0) {
      const raws = await redisPipeline<string | null>(
        members.map((k) => ['GET', `${REDIS_KEY_PREFIX}${k}`])
      );
      for (const raw of raws) {
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as LicenseKeyRecord;
          if (parsed.ownerDiscordId === cleanId) {
            records.push(parsed);
          }
        } catch {
          // ignore corrupt entry
        }
      }
    }
  } else {
    const db = await readLocalDb();
    records = Object.values(db.keys).filter((k) => k.ownerDiscordId === cleanId);
  }

  records.sort((a, b) => b.createdAt - a.createdAt);
  return records;
}

export async function linkVipKeyToDiscordId(opts: {
  key: string;
  discordUserId: string;
}): Promise<{
  ok: boolean;
  alreadyLinked?: boolean;
  reason?:
    | 'missing_fields'
    | 'not_found'
    | 'not_premium'
    | 'revoked'
    | 'expired'
    | 'key_owned_by_other';
  error?: string;
  record?: LicenseKeyRecord;
}> {
  const cleanUserId = String(opts.discordUserId || '').trim().slice(0, 40);
  const cleanKey = normalizeKey(opts.key || '');
  if (!cleanUserId || !cleanKey) {
    return {
      ok: false,
      reason: 'missing_fields',
      error: 'Masukkan kode Premium Key terlebih dahulu.',
    };
  }

  const rec = await getKeyRecord(cleanKey);
  if (!rec) {
    return { ok: false, reason: 'not_found', error: 'Premium Key tidak ditemukan.' };
  }
  if (rec.kind !== 'vip') {
    return { ok: false, reason: 'not_premium', error: 'Key ini bukan key Premium.' };
  }
  if (rec.revoked) {
    return {
      ok: false,
      reason: 'revoked',
      error: 'Key ini sudah dinonaktifkan (revoked).',
    };
  }
  const now = Date.now();
  if (rec.expiresAt !== null && now > rec.expiresAt) {
    return {
      ok: false,
      reason: 'expired',
      error: 'Premium Key ini sudah kedaluwarsa.',
    };
  }
  if (rec.ownerDiscordId && rec.ownerDiscordId !== cleanUserId) {
    return {
      ok: false,
      reason: 'key_owned_by_other',
      error: 'Premium Key ini sudah tertaut ke akun Discord lain.',
    };
  }

  const alreadyLinked = rec.ownerDiscordId === cleanUserId;
  if (!alreadyLinked) {
    rec.ownerDiscordId = cleanUserId;
    await saveKeyRecord(rec);
  }

  return { ok: true, alreadyLinked, record: rec };
}

export function formatPublicKey(rec: LicenseKeyRecord): PublicKeyView {
  return toPublicView(rec);
}
