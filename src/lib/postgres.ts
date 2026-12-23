import { neon, type NeonQueryFunction } from '@neondatabase/serverless';

export type StorageMode = 'postgres' | 'redis' | 'local';

interface GlobalPgState {
  url: string | null;
  sql: NeonQueryFunction<false, false> | null;
  schemaPromise: Promise<void> | null;
}

declare global {
  var __hxPostgresState: GlobalPgState | undefined;
}

export function getPostgresUrl(): string | null {
  const raw = (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.NEON_DATABASE_URL ||
    ''
  ).trim();
  return raw || null;
}

export function isPostgresConfigured(): boolean {
  return getPostgresUrl() !== null;
}

function getPgState(): GlobalPgState {
  if (!globalThis.__hxPostgresState) {
    globalThis.__hxPostgresState = {
      url: null,
      sql: null,
      schemaPromise: null,
    };
  }
  return globalThis.__hxPostgresState;
}

export function getSql(): NeonQueryFunction<false, false> {
  const url = getPostgresUrl();
  if (!url) {
    throw new Error('Neon Postgres belum dikonfigurasi (DATABASE_URL belum diset).');
  }
  const state = getPgState();
  if (!state.sql || state.url !== url) {
    state.url = url;
    state.sql = neon(url);
    state.schemaPromise = null;
  }
  return state.sql;
}

async function initSchema(sql: NeonQueryFunction<false, false>): Promise<void> {
  const ddl: string[] = [
    `CREATE TABLE IF NOT EXISTS afk_accounts (
      id TEXT PRIMARY KEY,
      last_seen BIGINT NOT NULL,
      data JSONB NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS afk_trades (
      id TEXT PRIMARY KEY,
      ts BIGINT NOT NULL,
      data JSONB NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_afk_trades_ts ON afk_trades (ts DESC)`,
    `CREATE TABLE IF NOT EXISTS afk_market_tx (
      id TEXT PRIMARY KEY,
      ts BIGINT NOT NULL,
      data JSONB NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_afk_market_tx_ts ON afk_market_tx (ts DESC)`,
    `CREATE TABLE IF NOT EXISTS hx_keys (
      key_code TEXT PRIMARY KEY,
      created_at BIGINT NOT NULL,
      expires_at BIGINT,
      revoked BOOLEAN NOT NULL DEFAULT FALSE,
      bind_hwid BOOLEAN NOT NULL DEFAULT TRUE,
      hwid_hash_global TEXT,
      client_id_hash TEXT,
      data JSONB NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_hx_keys_created ON hx_keys (created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_hx_keys_hwid ON hx_keys (hwid_hash_global) WHERE hwid_hash_global IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS idx_hx_keys_cid ON hx_keys (client_id_hash) WHERE client_id_hash IS NOT NULL`,
    `CREATE TABLE IF NOT EXISTS hx_challenges (
      sid TEXT PRIMARY KEY,
      expires_at BIGINT NOT NULL,
      data JSONB NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS hx_meta (
      k TEXT PRIMARY KEY,
      val TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS hx_rate_limits (
      bucket TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      reset_at BIGINT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS hx_vip_orders (
      order_code TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      amount_idr INTEGER NOT NULL,
      expires_at BIGINT NOT NULL,
      issued_key TEXT,
      delivered_at BIGINT,
      created_at BIGINT NOT NULL,
      paid_at BIGINT,
      data JSONB NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_hx_vip_orders_amount ON hx_vip_orders (status, amount_idr) WHERE status = 'pending'`,
    `CREATE INDEX IF NOT EXISTS idx_hx_vip_orders_undelivered ON hx_vip_orders (paid_at ASC) WHERE status = 'paid' AND issued_key IS NOT NULL AND delivered_at IS NULL`,
    `CREATE TABLE IF NOT EXISTS hx_vip_unmatched (
      id TEXT PRIMARY KEY,
      received_at BIGINT NOT NULL,
      data JSONB NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_hx_vip_unmatched_ts ON hx_vip_unmatched (received_at DESC)`,
    `CREATE TABLE IF NOT EXISTS hx_mutation_signals (
      id TEXT PRIMARY KEY,
      place_id BIGINT NOT NULL,
      job_id TEXT NOT NULL,
      zone INTEGER NOT NULL,
      mutation TEXT NOT NULL,
      fruit_name TEXT NOT NULL,
      size_percent DOUBLE PRECISION NOT NULL DEFAULT 0,
      worker_username TEXT NOT NULL,
      detected_at BIGINT NOT NULL,
      expires_at BIGINT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      data JSONB NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_hx_mut_sig_status_exp ON hx_mutation_signals (status, expires_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_hx_mut_sig_detected ON hx_mutation_signals (detected_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_hx_mut_sig_job ON hx_mutation_signals (job_id)`,
  ];

  await sql.transaction(ddl.map((stmt) => sql.query(stmt)));
}

export async function ensurePg(): Promise<NeonQueryFunction<false, false>> {
  const sql = getSql();
  const state = getPgState();
  if (!state.schemaPromise) {
    state.schemaPromise = initSchema(sql).catch((err) => {
      state.schemaPromise = null;
      throw err;
    });
  }
  await state.schemaPromise;
  return sql;
}

export function parseJsonRow<T>(val: unknown): T | null {
  if (val == null) return null;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return null;
    }
  }
  if (typeof val === 'object') {
    return val as T;
  }
  return null;
}
