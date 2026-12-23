import { isPostgresConfigured, type StorageMode } from '@/lib/postgres';

interface RedisConfig {
  url: string;
  token: string;
}

export type RedisArg = string | number;

function getRedisConfig(): RedisConfig | null {
  const url = (
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.KV_REST_API_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const token = (
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    ''
  ).trim();
  if (!url || !token) return null;
  return { url, token };
}

export function isRedisConfigured(): boolean {
  return !isPostgresConfigured() && getRedisConfig() !== null;
}

export function getStorageMode(): StorageMode {
  if (isPostgresConfigured()) return 'postgres';
  if (getRedisConfig() !== null) return 'redis';
  return 'local';
}

export async function redisCommand<T = unknown>(cmd: RedisArg[]): Promise<T> {
  const cfg = getRedisConfig();
  if (!cfg) {
    throw new Error('Upstash Redis belum dikonfigurasi');
  }
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(cmd),
    cache: 'no-store',
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Upstash Redis error (${res.status}): ${text || res.statusText}`);
  }
  const data = (await res.json()) as { result?: T; error?: string };
  if (data.error) {
    throw new Error(`Upstash Redis error: ${data.error}`);
  }
  return data.result as T;
}

export async function redisPipeline<T = unknown>(cmds: RedisArg[][]): Promise<T[]> {
  if (cmds.length === 0) return [];
  const cfg = getRedisConfig();
  if (!cfg) {
    throw new Error('Upstash Redis belum dikonfigurasi');
  }
  const res = await fetch(`${cfg.url}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(cmds),
    cache: 'no-store',
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Upstash Redis pipeline error (${res.status}): ${text || res.statusText}`);
  }
  const data = (await res.json()) as Array<{ result?: T; error?: string }>;
  return data.map((item) => {
    if (item && item.error) {
      throw new Error(`Upstash Redis pipeline error: ${item.error}`);
    }
    return item?.result as T;
  });
}

export function parseHashAll(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(raw)) {
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const k = raw[i];
      const v = raw[i + 1];
      if (k != null && v != null) {
        out[String(k)] = String(v);
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v != null) {
        out[k] = typeof v === 'string' ? v : JSON.stringify(v);
      }
    }
  }
  return out;
}
