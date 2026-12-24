import fs from 'fs';
import path from 'path';
import { isAdminRequest } from '@/lib/key-auth';
import { safeEqual, sha256Hex, verifyLicenseKey } from '@/lib/key-store';
import { ensurePg, isPostgresConfigured, parseJsonRow } from '@/lib/postgres';
import { isRedisConfigured, redisCommand, redisPipeline } from '@/lib/redis';
import type {
  MutationPosition,
  MutationSignalRecord,
  MutationSignalStatus,
} from '@/types/dashboard';

export const DEFAULT_PLACE_ID = 86473586185495;
export const DEFAULT_TTL_SEC = 0; // 0 = no arbitrary timer expiry; expires only on night reset or client hop ACK
export const MAX_NIGHT_TTL_SEC = 4 * 3600;
export const MAX_BATCH = 200;
export const PRUNE_AFTER_EXPIRED_SEC = 0; // delete immediately once night-reset expires or claimed/taken
export const PRUNE_MAX_AGE_SEC = 86400;

const LOCAL_FILE = path.join(process.cwd(), 'mutations.json');
const REDIS_SIGNALS_KEY = 'hx:mutation_signals';
const AUTH_CACHE_TTL_MS = 30_000;
const AUTH_CACHE_MAX = 500;

interface AuthCacheEntry {
  exp: number;
  ok: boolean;
  kind: string;
  reason?: string;
  msg?: string;
}

interface GlobalMutState {
  localLoaded: boolean;
  localMap: Map<string, MutationSignalRecord>;
  authCache: Map<string, AuthCacheEntry>;
}

declare global {
  var __hxMutationState: GlobalMutState | undefined;
}

function getState(): GlobalMutState {
  if (!globalThis.__hxMutationState) {
    globalThis.__hxMutationState = {
      localLoaded: false,
      localMap: new Map<string, MutationSignalRecord>(),
      authCache: new Map<string, AuthCacheEntry>(),
    };
  }
  return globalThis.__hxMutationState;
}

function loadLocalMap(): Map<string, MutationSignalRecord> {
  const st = getState();
  if (st.localLoaded) return st.localMap;
  st.localLoaded = true;
  try {
    if (fs.existsSync(LOCAL_FILE)) {
      const raw = fs.readFileSync(LOCAL_FILE, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const norm = normalizeMutationSignalInput(item);
          if (norm) st.localMap.set(norm.id, norm);
        }
      }
    }
  } catch (err) {
    console.error('[mutation-store] Failed to read mutations.json:', err);
  }
  return st.localMap;
}

function saveLocalMap(map: Map<string, MutationSignalRecord>): void {
  try {
    const arr = Array.from(map.values()).sort((a, b) => b.detectedAt - a.detectedAt);
    fs.writeFileSync(LOCAL_FILE, JSON.stringify(arr, null, 2), 'utf8');
  } catch (err) {
    console.error('[mutation-store] Failed to write mutations.json:', err);
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function slugPart(val: string): string {
  const cleaned = val
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  return cleaned || 'x';
}

function normalizeStatus(raw: unknown): MutationSignalStatus {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (s === 'claimed' || s === 'expired' || s === 'active') return s;
  return 'active';
}

function normalizeTimestampSec(raw: unknown, fallbackSec: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallbackSec;
  return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
}

function normalizePosition(raw: unknown): MutationPosition {
  if (!raw || typeof raw !== 'object') {
    return { x: 0, y: 0, z: 0 };
  }
  const obj = raw as Record<string, unknown>;
  const x = Number(obj.x ?? obj.X ?? 0);
  const y = Number(obj.y ?? obj.Y ?? 0);
  const z = Number(obj.z ?? obj.Z ?? 0);
  return {
    x: Number.isFinite(x) ? round2(x) : 0,
    y: Number.isFinite(y) ? round2(y) : 0,
    z: Number.isFinite(z) ? round2(z) : 0,
  };
}

function withEffectiveStatus(rec: MutationSignalRecord, nowSec: number): MutationSignalRecord {
  if (rec.status === 'active' && rec.expiresAt > 0 && nowSec >= rec.expiresAt) {
    return { ...rec, status: 'expired' };
  }
  return rec;
}

function shouldPruneSignal(rec: MutationSignalRecord, nowSec: number): boolean {
  const hardCutoff = nowSec - PRUNE_MAX_AGE_SEC;
  if (rec.expiresAt > 0 && rec.expiresAt <= nowSec) return true;
  if (rec.status !== 'active') return true;
  if (rec.detectedAt < hardCutoff) return true;
  return false;
}

export function redactMutationSignal(rec: MutationSignalRecord): MutationSignalRecord {
  return { ...rec, workerUsername: '' };
}

export function normalizeMutationSignalInput(
  raw: unknown,
  nowSec: number = Math.floor(Date.now() / 1000)
): MutationSignalRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  const jobId = String(obj.jobId ?? obj.JobId ?? '').trim().slice(0, 128);
  if (!jobId) return null;

  const placeRaw = Number(obj.placeId ?? obj.PlaceId ?? DEFAULT_PLACE_ID);
  const placeId = Number.isFinite(placeRaw) && placeRaw > 0 ? Math.floor(placeRaw) : DEFAULT_PLACE_ID;

  const zoneRaw = Number(obj.zone ?? obj.Zone ?? 0);
  const zone = Number.isFinite(zoneRaw) && zoneRaw >= 0 ? Math.floor(zoneRaw) : 0;

  const rawZoneName = String(obj.zoneName ?? obj.ZoneName ?? '').trim().slice(0, 64);
  const zoneName = rawZoneName || (zone > 0 ? `Zone ${zone}` : 'Unknown');

  const mutation = String(obj.mutation ?? obj.Mutation ?? 'Normal').trim().slice(0, 80) || 'Normal';
  const fruitName = String(obj.fruitName ?? obj.fruit ?? obj.Fruit ?? 'Unknown').trim().slice(0, 80) || 'Unknown';

  const sizeRaw = Number(obj.sizePercent ?? obj.giant ?? obj.Giant ?? 0);
  const sizePercent = Number.isFinite(sizeRaw) && sizeRaw >= 0 ? round2(sizeRaw) : 0;

  const position = normalizePosition(obj.position ?? obj.pos);
  const workerUsername = String(obj.workerUsername ?? obj.worker ?? obj.username ?? 'worker')
    .trim()
    .slice(0, 64) || 'worker';

  const detectedAt = normalizeTimestampSec(obj.detectedAt ?? obj.ts, nowSec);
  const rawExpiresNum = Number(obj.expiresAt);
  let expiresAt = 0;
  if (Number.isFinite(rawExpiresNum) && rawExpiresNum > 0) {
    const normExp = normalizeTimestampSec(rawExpiresNum, 0);
    if (normExp > 0) {
      expiresAt = Math.min(Math.max(normExp, detectedAt + 30), detectedAt + MAX_NIGHT_TTL_SEC);
    }
  }

  let status = normalizeStatus(obj.status);
  if (status === 'active' && expiresAt > 0 && nowSec >= expiresAt) {
    status = 'expired';
  }

  const rawId = String(obj.id ?? obj.signalId ?? '').trim().slice(0, 120);
  const id =
    rawId ||
    `${jobId.slice(0, 8)}_z${zone}_${slugPart(fruitName)}_${slugPart(mutation)}_${Math.round(sizePercent)}_${Math.round(position.x)}_${Math.round(position.z)}`;

  return {
    id,
    placeId,
    jobId,
    zone,
    zoneName,
    mutation,
    fruitName,
    sizePercent,
    position,
    workerUsername,
    detectedAt,
    expiresAt,
    status,
  };
}

function splitMutationTokens(val: string): string[] {
  return val
    .split('+')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
}

function matchesMutationFilter(sigMut: string, wanted: string[]): boolean {
  if (wanted.length === 0) return true;
  const sigTokens = new Set(splitMutationTokens(sigMut));
  const sigLower = sigMut.trim().toLowerCase();
  for (const w of wanted) {
    if (sigTokens.has(w) || sigLower === w) return true;
  }
  return false;
}

export interface MutationListFilters {
  status?: MutationSignalStatus | 'all';
  mutation?: string;
  mutations?: string[];
  minSize?: number;
  placeId?: number;
  jobId?: string;
  since?: number;
  limit?: number;
}

async function prunePgSignals(sql: Awaited<ReturnType<typeof ensurePg>>, nowSec: number): Promise<void> {
  const hardCutoff = nowSec - PRUNE_MAX_AGE_SEC;
  await sql.query(
    `DELETE FROM hx_mutation_signals
     WHERE (expires_at > 0 AND expires_at <= $1)
        OR status <> 'active'
        OR detected_at < $2`,
    [nowSec, hardCutoff]
  );
}

export async function upsertMutationSignals(
  rawInputs: unknown[]
): Promise<{ accepted: MutationSignalRecord[]; rejected: number }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const slice = rawInputs.slice(0, MAX_BATCH);
  const accepted: MutationSignalRecord[] = [];
  let rejected = 0;

  for (const item of slice) {
    const rec = normalizeMutationSignalInput(item, nowSec);
    if (!rec) {
      rejected += 1;
      continue;
    }
    accepted.push(rec);
  }
  if (rawInputs.length > MAX_BATCH) {
    rejected += rawInputs.length - MAX_BATCH;
  }
  if (accepted.length === 0) {
    return { accepted: [], rejected };
  }

  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    await sql.transaction(
      accepted.map((r) =>
        sql.query(
          `INSERT INTO hx_mutation_signals
            (id, place_id, job_id, zone, mutation, fruit_name, size_percent, worker_username, detected_at, expires_at, status, data)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)
           ON CONFLICT (id) DO UPDATE SET
             place_id = EXCLUDED.place_id,
             job_id = EXCLUDED.job_id,
             zone = EXCLUDED.zone,
             mutation = EXCLUDED.mutation,
             fruit_name = EXCLUDED.fruit_name,
             size_percent = EXCLUDED.size_percent,
             worker_username = EXCLUDED.worker_username,
             detected_at = GREATEST(hx_mutation_signals.detected_at, EXCLUDED.detected_at),
             expires_at = CASE
               WHEN EXCLUDED.expires_at = 0 THEN 0
               WHEN hx_mutation_signals.expires_at = 0 THEN EXCLUDED.expires_at
               ELSE GREATEST(hx_mutation_signals.expires_at, EXCLUDED.expires_at)
             END,
             status = CASE
               WHEN hx_mutation_signals.status = 'claimed' THEN 'claimed'
               ELSE EXCLUDED.status
             END,
             data = CASE
               WHEN hx_mutation_signals.status = 'claimed'
                 THEN jsonb_set(EXCLUDED.data, '{status}', '"claimed"'::jsonb)
               ELSE EXCLUDED.data
             END`,
          [
            r.id,
            r.placeId,
            r.jobId,
            r.zone,
            r.mutation,
            r.fruitName,
            r.sizePercent,
            r.workerUsername,
            r.detectedAt,
            r.expiresAt,
            r.status,
            JSON.stringify(r),
          ]
        )
      )
    );
    await prunePgSignals(sql, nowSec).catch(() => {});
    return { accepted, rejected };
  }

  if (isRedisConfigured()) {
    const cmds = accepted.map((r) => ['HSET', REDIS_SIGNALS_KEY, r.id, JSON.stringify(r)]);
    await redisPipeline(cmds);
    // Light prune/cap on Redis
    const rawAll = await redisCommand<unknown>(['HGETALL', REDIS_SIGNALS_KEY]);
    const entries: MutationSignalRecord[] = [];
    if (Array.isArray(rawAll)) {
      for (let i = 0; i + 1 < rawAll.length; i += 2) {
        const parsed = normalizeMutationSignalInput(
          (() => {
            try {
              return JSON.parse(String(rawAll[i + 1]));
            } catch {
              return null;
            }
          })(),
          nowSec
        );
        if (parsed) entries.push(parsed);
      }
    }
    const toDelete: string[] = [];
    for (let i = 0; i < entries.length; i++) {
      if (shouldPruneSignal(entries[i], nowSec)) {
        toDelete.push(entries[i].id);
      }
    }
    if (toDelete.length > 0) {
      await redisCommand(['HDEL', REDIS_SIGNALS_KEY, ...toDelete]);
    }
    return { accepted, rejected };
  }

  const map = loadLocalMap();
  for (const r of accepted) {
    const prev = map.get(r.id);
    if (prev && prev.status === 'claimed') {
      map.set(r.id, { ...r, status: 'claimed', detectedAt: Math.max(prev.detectedAt, r.detectedAt), expiresAt: r.expiresAt === 0 ? 0 : Math.max(prev.expiresAt, r.expiresAt) });
    } else {
      map.set(r.id, r);
    }
  }
  for (const [id, rec] of map.entries()) {
    if (shouldPruneSignal(rec, nowSec)) {
      map.delete(id);
    }
  }
  saveLocalMap(map);
  return { accepted, rejected };
}

export async function listMutationSignals(
  filters: MutationListFilters = {}
): Promise<MutationSignalRecord[]> {
  const nowSec = Math.floor(Date.now() / 1000);
  const statusFilter = filters.status || 'active';
  const rawLimit = Number(filters.limit);
  const hasLimit = Number.isFinite(rawLimit) && rawLimit > 0;
  const limit = hasLimit ? Math.floor(rawLimit) : 0;
  const minSize = Number(filters.minSize);
  const hasMinSize = Number.isFinite(minSize) && minSize > 0;
  const placeId = Number(filters.placeId);
  const hasPlace = Number.isFinite(placeId) && placeId > 0;
  const jobId = filters.jobId ? filters.jobId.trim() : '';
  const since = Number(filters.since);
  const hasSince = Number.isFinite(since) && since > 0;

  const wantedSet = new Set<string>();
  if (filters.mutation) {
    for (const part of filters.mutation.split(',')) {
      const cleaned = part.trim().toLowerCase();
      if (cleaned) wantedSet.add(cleaned);
    }
  }
  if (Array.isArray(filters.mutations)) {
    for (const m of filters.mutations) {
      const cleaned = String(m || '').trim().toLowerCase();
      if (cleaned) wantedSet.add(cleaned);
    }
  }
  const wantedMuts = Array.from(wantedSet);

  let records: MutationSignalRecord[] = [];
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    await prunePgSignals(sql, nowSec).catch(() => {});
    const conds: string[] = [];
    const params: unknown[] = [];
    if (hasPlace) {
      params.push(Math.floor(placeId));
      conds.push(`place_id = $${params.length}`);
    }
    if (jobId) {
      params.push(jobId);
      conds.push(`job_id = $${params.length}`);
    }
    if (hasSince) {
      params.push(Math.floor(since));
      conds.push(`detected_at >= $${params.length}`);
    }
    if (hasMinSize) {
      params.push(minSize);
      conds.push(`size_percent >= $${params.length}`);
    }
    if (statusFilter === 'active') {
      params.push(nowSec);
      conds.push(`status = 'active' AND (expires_at = 0 OR expires_at > $${params.length})`);
    } else if (statusFilter === 'claimed') {
      conds.push(`status = 'claimed'`);
    } else if (statusFilter === 'expired') {
      params.push(nowSec);
      conds.push(`(status = 'expired' OR (status = 'active' AND expires_at > 0 AND expires_at <= $${params.length}))`);
    }
    const whereClause = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    let limitClause = '';
    if (hasLimit && wantedMuts.length === 0) {
      params.push(limit);
      limitClause = `LIMIT $${params.length}`;
    }
    const rows = (await sql.query(
      `SELECT data, status, expires_at FROM hx_mutation_signals
       ${whereClause}
       ORDER BY detected_at DESC
       ${limitClause}`,
      params
    )) as Array<{ data: unknown; status: string; expires_at: number | string }>;
    for (const row of rows) {
      const parsed = parseJsonRow<MutationSignalRecord>(row.data);
      if (parsed) {
        parsed.status = normalizeStatus(row.status);
        records.push(withEffectiveStatus(parsed, nowSec));
      }
    }
  } else if (isRedisConfigured()) {
    const rawAll = await redisCommand<unknown>(['HGETALL', REDIS_SIGNALS_KEY]);
    const staleIds: string[] = [];
    if (Array.isArray(rawAll)) {
      for (let i = 0; i + 1 < rawAll.length; i += 2) {
        try {
          const parsed = JSON.parse(String(rawAll[i + 1])) as MutationSignalRecord;
          const norm = normalizeMutationSignalInput(parsed, nowSec);
          if (norm) {
            if (shouldPruneSignal(norm, nowSec)) {
              staleIds.push(norm.id);
            } else {
              records.push(withEffectiveStatus(norm, nowSec));
            }
          } else {
            staleIds.push(String(rawAll[i]));
          }
        } catch {
          staleIds.push(String(rawAll[i]));
        }
      }
    }
    if (staleIds.length > 0) {
      await redisCommand(['HDEL', REDIS_SIGNALS_KEY, ...staleIds]).catch(() => {});
    }
  } else {
    const map = loadLocalMap();
    let prunedAny = false;
    for (const [id, rec] of map.entries()) {
      if (shouldPruneSignal(rec, nowSec)) {
        map.delete(id);
        prunedAny = true;
      } else {
        records.push(withEffectiveStatus(rec, nowSec));
      }
    }
    if (prunedAny) saveLocalMap(map);
  }

  const filtered = records
    .filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (hasPlace && r.placeId !== Math.floor(placeId)) return false;
      if (jobId && r.jobId !== jobId) return false;
      if (hasSince && r.detectedAt < Math.floor(since)) return false;
      if (hasMinSize && r.sizePercent < minSize) return false;
      if (!matchesMutationFilter(r.mutation, wantedMuts)) return false;
      return true;
    })
    .sort((a, b) => b.detectedAt - a.detectedAt);
  return hasLimit ? filtered.slice(0, limit) : filtered;
}

export async function updateMutationSignalStatus(
  id: string,
  status: MutationSignalStatus
): Promise<MutationSignalRecord | null> {
  const cleanId = id.trim();
  if (!cleanId) return null;
  const nowSec = Math.floor(Date.now() / 1000);

  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      `UPDATE hx_mutation_signals
       SET status = $2,
           data = jsonb_set(data, '{status}', to_jsonb($2::text))
       WHERE id = $1
       RETURNING data, status`,
      [cleanId, status]
    )) as Array<{ data: unknown; status: string }>;
    if (rows.length === 0) return null;
    const parsed = parseJsonRow<MutationSignalRecord>(rows[0].data);
    if (!parsed) return null;
    parsed.status = normalizeStatus(rows[0].status);
    return withEffectiveStatus(parsed, nowSec);
  }

  if (isRedisConfigured()) {
    const raw = await redisCommand<string | null>(['HGET', REDIS_SIGNALS_KEY, cleanId]);
    if (!raw) return null;
    let parsed: MutationSignalRecord | null = null;
    try {
      parsed = JSON.parse(raw) as MutationSignalRecord;
    } catch {
      return null;
    }
    const updated: MutationSignalRecord = { ...parsed, status };
    await redisCommand(['HSET', REDIS_SIGNALS_KEY, cleanId, JSON.stringify(updated)]);
    return withEffectiveStatus(updated, nowSec);
  }

  const map = loadLocalMap();
  const existing = map.get(cleanId);
  if (!existing) return null;
  const updated: MutationSignalRecord = { ...existing, status };
  map.set(cleanId, updated);
  saveLocalMap(map);
  return withEffectiveStatus(updated, nowSec);
}

export async function updateMutationSignalsByJobId(
  jobId: string,
  status: MutationSignalStatus,
  opts: { onlyActive?: boolean } = {}
): Promise<MutationSignalRecord[]> {
  const cleanJobId = jobId.trim();
  if (!cleanJobId) return [];
  const onlyActive = opts.onlyActive ?? true;
  const nowSec = Math.floor(Date.now() / 1000);

  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      onlyActive
        ? `UPDATE hx_mutation_signals
           SET status = $2,
               data = jsonb_set(data, '{status}', to_jsonb($2::text))
           WHERE job_id = $1 AND status = 'active'
           RETURNING data, status`
        : `UPDATE hx_mutation_signals
           SET status = $2,
               data = jsonb_set(data, '{status}', to_jsonb($2::text))
           WHERE job_id = $1
           RETURNING data, status`,
      [cleanJobId, status]
    )) as Array<{ data: unknown; status: string }>;
    const updated: MutationSignalRecord[] = [];
    for (const row of rows) {
      const parsed = parseJsonRow<MutationSignalRecord>(row.data);
      if (parsed) {
        parsed.status = normalizeStatus(row.status);
        updated.push(withEffectiveStatus(parsed, nowSec));
      }
    }
    return updated;
  }

  if (isRedisConfigured()) {
    const rawAll = await redisCommand<unknown>(['HGETALL', REDIS_SIGNALS_KEY]);
    const updated: MutationSignalRecord[] = [];
    const cmds: (string | number)[][] = [];
    if (Array.isArray(rawAll)) {
      for (let i = 0; i + 1 < rawAll.length; i += 2) {
        try {
          const parsed = JSON.parse(String(rawAll[i + 1])) as MutationSignalRecord;
          if (parsed.jobId !== cleanJobId) continue;
          const eff = withEffectiveStatus(parsed, nowSec);
          if (onlyActive && eff.status !== 'active' && parsed.status !== 'active') continue;
          const nextRec: MutationSignalRecord = { ...parsed, status };
          cmds.push(['HSET', REDIS_SIGNALS_KEY, String(rawAll[i]), JSON.stringify(nextRec)]);
          updated.push(withEffectiveStatus(nextRec, nowSec));
        } catch {
          // skip corrupt entry
        }
      }
    }
    if (cmds.length > 0) {
      await redisPipeline(cmds);
    }
    return updated;
  }

  const map = loadLocalMap();
  const updated: MutationSignalRecord[] = [];
  let changed = false;
  for (const [id, rec] of map.entries()) {
    if (rec.jobId !== cleanJobId) continue;
    const eff = withEffectiveStatus(rec, nowSec);
    if (onlyActive && eff.status !== 'active' && rec.status !== 'active') continue;
    const nextRec: MutationSignalRecord = { ...rec, status };
    map.set(id, nextRec);
    updated.push(withEffectiveStatus(nextRec, nowSec));
    changed = true;
  }
  if (changed) saveLocalMap(map);
  return updated;
}

export async function deleteMutationSignal(id: string): Promise<boolean> {
  const cleanId = id.trim();
  if (!cleanId) return false;
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      `DELETE FROM hx_mutation_signals WHERE id = $1 RETURNING id`,
      [cleanId]
    )) as Array<{ id: string }>;
    return rows.length > 0;
  }
  if (isRedisConfigured()) {
    const removed = await redisCommand<number>(['HDEL', REDIS_SIGNALS_KEY, cleanId]);
    return Number(removed) > 0;
  }
  const map = loadLocalMap();
  const existed = map.delete(cleanId);
  if (existed) saveLocalMap(map);
  return existed;
}

export async function deleteMutationSignalsByJobId(jobId: string): Promise<number> {
  const cleanJobId = jobId.trim();
  if (!cleanJobId) return 0;
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      `DELETE FROM hx_mutation_signals WHERE job_id = $1 RETURNING id`,
      [cleanJobId]
    )) as Array<{ id: string }>;
    return rows.length;
  }
  if (isRedisConfigured()) {
    const rawAll = await redisCommand<unknown>(['HGETALL', REDIS_SIGNALS_KEY]);
    const toDelete: string[] = [];
    if (Array.isArray(rawAll)) {
      for (let i = 0; i + 1 < rawAll.length; i += 2) {
        try {
          const parsed = JSON.parse(String(rawAll[i + 1])) as MutationSignalRecord;
          if (parsed.jobId === cleanJobId) {
            toDelete.push(String(rawAll[i]));
          }
        } catch {
          // skip corrupt entry
        }
      }
    }
    if (toDelete.length > 0) {
      await redisCommand(['HDEL', REDIS_SIGNALS_KEY, ...toDelete]);
    }
    return toDelete.length;
  }
  const map = loadLocalMap();
  let removed = 0;
  for (const [id, rec] of map.entries()) {
    if (rec.jobId === cleanJobId) {
      map.delete(id);
      removed += 1;
    }
  }
  if (removed > 0) saveLocalMap(map);
  return removed;
}

export async function clearMutationSignals(mode: 'expired' | 'all' = 'expired'): Promise<number> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    if (mode === 'all') {
      const rows = (await sql.query(
        `DELETE FROM hx_mutation_signals RETURNING id`
      )) as Array<{ id: string }>;
      return rows.length;
    }
    const rows = (await sql.query(
      `DELETE FROM hx_mutation_signals WHERE status = 'expired' OR (expires_at > 0 AND expires_at <= $1) RETURNING id`,
      [nowSec]
    )) as Array<{ id: string }>;
    return rows.length;
  }

  if (isRedisConfigured()) {
    if (mode === 'all') {
      const count = await redisCommand<number>(['HLEN', REDIS_SIGNALS_KEY]);
      await redisCommand(['DEL', REDIS_SIGNALS_KEY]);
      return Number(count || 0);
    }
    const rawAll = await redisCommand<unknown>(['HGETALL', REDIS_SIGNALS_KEY]);
    const toDelete: string[] = [];
    if (Array.isArray(rawAll)) {
      for (let i = 0; i + 1 < rawAll.length; i += 2) {
        try {
          const rec = JSON.parse(String(rawAll[i + 1])) as MutationSignalRecord;
          const exp = Number(rec.expiresAt || 0);
          if (rec.status === 'expired' || (exp > 0 && exp <= nowSec)) {
            toDelete.push(String(rawAll[i]));
          }
        } catch {
          toDelete.push(String(rawAll[i]));
        }
      }
    }
    if (toDelete.length > 0) {
      await redisCommand(['HDEL', REDIS_SIGNALS_KEY, ...toDelete]);
    }
    return toDelete.length;
  }

  const map = loadLocalMap();
  if (mode === 'all') {
    const n = map.size;
    map.clear();
    saveLocalMap(map);
    return n;
  }
  let removed = 0;
  for (const [id, rec] of map.entries()) {
    if (rec.status === 'expired' || (rec.expiresAt > 0 && rec.expiresAt <= nowSec)) {
      map.delete(id);
      removed += 1;
    }
  }
  if (removed > 0) saveLocalMap(map);
  return removed;
}

export interface MutationAuthResult {
  authorized: boolean;
  role?: 'admin' | 'worker' | 'premium';
  status?: number;
  reason?: string;
  error?: string;
}

export async function authorizeMutationRequest(
  req: Request,
  purpose: 'read' | 'write' | 'claim'
): Promise<MutationAuthResult> {
  if (isAdminRequest(req)) {
    return { authorized: true, role: 'admin' };
  }

  const url = new URL(req.url);
  const authHeader = (req.headers.get('authorization') || '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const workerSecretConfigured = (process.env.MUTATION_WORKER_SECRET || '').trim();
  if (workerSecretConfigured) {
    const providedSecret = (
      req.headers.get('x-worker-secret') ||
      bearerToken ||
      url.searchParams.get('secret') ||
      ''
    ).trim();
    if (providedSecret && safeEqual(providedSecret, workerSecretConfigured)) {
      return { authorized: true, role: 'worker' };
    }
  } else if (purpose === 'write') {
    // Allow dedicated alt/worker accounts to publish signals without requiring an HWID-bound
    // Premium key when MUTATION_WORKER_SECRET is not configured (mirrors POST /api/report).
    // Still protected by IP rate limit, payload cap, MAX_BATCH, and strict Section A schema.
    return { authorized: true, role: 'worker' };
  }

  const key = (
    req.headers.get('x-hexahub-key') ||
    url.searchParams.get('key') ||
    ''
  )
    .trim()
    .toUpperCase();
  const hwid = (
    req.headers.get('x-hexahub-hwid') ||
    url.searchParams.get('hwid') ||
    ''
  ).trim();
  const clientId = (
    req.headers.get('x-hexahub-clientid') ||
    url.searchParams.get('clientId') ||
    ''
  ).trim();
  const username = (url.searchParams.get('username') || '').trim() || undefined;
  const userIdRaw = Number(url.searchParams.get('userId'));
  const userId = Number.isFinite(userIdRaw) && userIdRaw > 0 ? Math.floor(userIdRaw) : null;

  if (purpose === 'write' && workerSecretConfigured && !key) {
    return {
      authorized: false,
      status: 403,
      reason: 'invalid_worker_secret',
      error: 'Invalid or missing X-Worker-Secret.',
    };
  }

  if (key || hwid || clientId) {
    const st = getState();
    const cacheKey = sha256Hex(`${key}|${hwid}|${clientId}`).slice(0, 24);
    const nowMs = Date.now();
    const cached = st.authCache.get(cacheKey);
    let check: AuthCacheEntry;

    if (cached && cached.exp > nowMs) {
      check = cached;
    } else {
      const res = await verifyLicenseKey({
        key,
        hwid,
        clientId: clientId || undefined,
        username,
        userId,
        heartbeat: true,
      });
      check = {
        exp: nowMs + AUTH_CACHE_TTL_MS,
        ok: res.valid === true,
        kind: String(res.type || 'free').toLowerCase(),
        reason: res.reason,
        msg: res.message,
      };
      if (st.authCache.size >= AUTH_CACHE_MAX) {
        const firstKey = st.authCache.keys().next().value;
        if (firstKey) st.authCache.delete(firstKey);
      }
      st.authCache.set(cacheKey, check);
    }

    if (!check.ok) {
      return {
        authorized: false,
        status: 403,
        reason: check.reason || 'invalid_key',
        error: check.msg || 'Invalid or expired key.',
      };
    }
    if (check.kind === 'vip' || check.kind === 'premium') {
      return { authorized: true, role: 'premium' };
    }
    return {
      authorized: false,
      status: 403,
      reason: 'premium_required',
      error: 'Premium key required for Mutation Hunter feed.',
    };
  }

  return {
    authorized: false,
    status: 401,
    reason: 'unauthorized',
    error: 'Unauthorized: Premium key, worker secret, or admin login required.',
  };
}
