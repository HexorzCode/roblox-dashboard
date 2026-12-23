import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensurePg, isPostgresConfigured, parseJsonRow } from './postgres';
import { isRedisConfigured, redisCommand, redisPipeline } from './redis';
import { createLicenseKey, safeEqual } from './key-store';

export type VipPlanId = '3d' | '7d' | '30d';

export interface VipPlanConfig {
  id: VipPlanId;
  label: string;
  durationDays: number;
  ttlHours: number;
  amountIdr: number;
  usdRef: string;
  badge?: string;
}

export const VIP_PLANS: Record<VipPlanId, VipPlanConfig> = {
  '3d': {
    id: '3d',
    label: 'Premium 3 Day',
    durationDays: 3,
    ttlHours: 72,
    amountIdr: 15000,
    usdRef: '$1.00',
  },
  '7d': {
    id: '7d',
    label: 'Premium 7 Day',
    durationDays: 7,
    ttlHours: 168,
    amountIdr: 30000,
    usdRef: '$2.00',
  },
  '30d': {
    id: '30d',
    label: 'Premium 30 Day',
    durationDays: 30,
    ttlHours: 720,
    amountIdr: 80000,
    usdRef: '$5.00',
    badge: 'Best Value',
  },
};

export interface VipOrderRecord {
  orderCode: string;
  planId: VipPlanId;
  planLabel: string;
  durationDays: number;
  ttlHours: number;
  baseAmountIdr?: number;
  amountIdr: number;
  uniqueCode?: number;
  discordUserId: string;
  discordUsername: string;
  status: 'pending' | 'paid' | 'expired';
  createdAt: number;
  expiresAt: number;
  paidAt: number | null;
  issuedKey: string | null;
  keyExpiresAt: number | null;
  supporterName: string | null;
  paymentRef: string | null;
  paidAmountIdr: number | null;
  deliveredAt?: number | null;
}

export interface UnmatchedWebhookRecord {
  id: string;
  receivedAt: number;
  amountIdr: number;
  currency: string;
  supporterName: string;
  message: string;
  paymentRef: string | null;
  reason: string;
}

const REDIS_ORDER_PREFIX = 'hxvip:order:';
const REDIS_AMOUNT_PREFIX = 'hxvip:amount:';
const REDIS_ORDERS_SET = 'hxvip:orders';
const REDIS_UNDELIVERED_SET = 'hxvip:undelivered';
const REDIS_UNMATCHED_KEY = 'hxvip:unmatched';
const ORDER_TTL_MS = 24 * 60 * 60 * 1000; // 24h to pay
const LOCAL_VIP_FILE = path.join(process.cwd(), 'vip-orders.json');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface LocalVipDb {
  orders: Record<string, VipOrderRecord>;
  unmatched: UnmatchedWebhookRecord[];
}

export function getSociabuzzUrl(): string {
  return (process.env.SOCIABUZZ_TRIBE_URL || 'https://sociabuzz.com/hexorz/tribe').trim();
}

export function isValidVipBotSecret(req: Request): boolean {
  const configured = (process.env.VIP_BOT_SECRET || process.env.KEY_ADMIN_PASSWORD || '').trim();
  if (!configured) return false;
  const provided = (
    req.headers.get('x-vip-bot-secret') ||
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    ''
  ).trim();
  if (!provided) return false;
  return safeEqual(provided, configured);
}

export function isValidSociabuzzToken(req: Request, bodyToken?: string | null): boolean {
  const configured = (process.env.SOCIABUZZ_WEBHOOK_TOKEN || '').trim();
  // If no token is configured yet, allow requests (so initial test webhook works smoothly).
  if (!configured) return true;
  const url = new URL(req.url);
  const candidates = [
    req.headers.get('sb-webhook-token'),
    req.headers.get('x-callback-token'),
    req.headers.get('x-sociabuzz-token'),
    req.headers.get('x-webhook-token'),
    req.headers.get('x-webhook-secret'),
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, ''),
    url.searchParams.get('token'),
    bodyToken || null,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  return candidates.some((c) => safeEqual(c, configured));
}

export function normalizeOrderCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
}

export function extractOrderCode(text: string): string | null {
  if (!text) return null;
  const match = String(text).toUpperCase().match(/\b(HEX-[A-Z0-9]{4,8})\b/);
  return match ? match[1] : null;
}

function generateOrderCode(): string {
  const bytes = crypto.randomBytes(5);
  let suffix = '';
  for (let i = 0; i < 5; i++) {
    suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `HEX-${suffix}`;
}

async function readLocalVipDb(): Promise<LocalVipDb> {
  try {
    const raw = await fs.readFile(LOCAL_VIP_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalVipDb>;
    return {
      orders: parsed.orders && typeof parsed.orders === 'object' ? parsed.orders : {},
      unmatched: Array.isArray(parsed.unmatched) ? parsed.unmatched : [],
    };
  } catch {
    return { orders: {}, unmatched: [] };
  }
}

async function writeLocalVipDb(db: LocalVipDb): Promise<void> {
  await fs.writeFile(LOCAL_VIP_FILE, JSON.stringify(db, null, 2), 'utf8');
}

export async function getVipOrder(orderCode: string): Promise<VipOrderRecord | null> {
  const code = normalizeOrderCode(orderCode);
  if (!code) return null;
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      'SELECT data FROM hx_vip_orders WHERE order_code = $1 LIMIT 1',
      [code]
    )) as Array<{ data: unknown }>;
    const rec = rows.length > 0 ? parseJsonRow<VipOrderRecord>(rows[0].data) : null;
    if (rec && rec.status === 'pending' && Date.now() > rec.expiresAt) {
      rec.status = 'expired';
    }
    return rec;
  }
  if (isRedisConfigured()) {
    const raw = await redisCommand<string | null>(['GET', `${REDIS_ORDER_PREFIX}${code}`]);
    if (!raw) return null;
    try {
      const rec = JSON.parse(raw) as VipOrderRecord;
      if (rec.status === 'pending' && Date.now() > rec.expiresAt) {
        rec.status = 'expired';
      }
      return rec;
    } catch {
      return null;
    }
  }
  const db = await readLocalVipDb();
  const rec = db.orders[code] || null;
  if (rec && rec.status === 'pending' && Date.now() > rec.expiresAt) {
    rec.status = 'expired';
  }
  return rec;
}

async function saveVipOrder(order: VipOrderRecord): Promise<void> {
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    await sql.query(
      `INSERT INTO hx_vip_orders (
         order_code, status, amount_idr, expires_at, issued_key,
         delivered_at, created_at, paid_at, data
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
       ON CONFLICT (order_code) DO UPDATE SET
         status = EXCLUDED.status,
         amount_idr = EXCLUDED.amount_idr,
         expires_at = EXCLUDED.expires_at,
         issued_key = EXCLUDED.issued_key,
         delivered_at = EXCLUDED.delivered_at,
         paid_at = EXCLUDED.paid_at,
         data = EXCLUDED.data`,
      [
        order.orderCode,
        order.status,
        order.amountIdr,
        order.expiresAt,
        order.issuedKey,
        order.deliveredAt ?? null,
        order.createdAt,
        order.paidAt,
        JSON.stringify(order),
      ]
    );
    return;
  }
  if (isRedisConfigured()) {
    const ttlSec = 60 * 60 * 24 * 30; // keep history 30 days
    await redisPipeline([
      ['SET', `${REDIS_ORDER_PREFIX}${order.orderCode}`, JSON.stringify(order), 'EX', ttlSec],
      ['SADD', REDIS_ORDERS_SET, order.orderCode],
    ]);
    return;
  }
  const db = await readLocalVipDb();
  db.orders[order.orderCode] = order;
  await writeLocalVipDb(db);
}

export async function findPendingOrderByAmount(amountIdr: number): Promise<VipOrderRecord | null> {
  const target = Math.round(Number(amountIdr) || 0);
  if (target <= 0) return null;
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      `SELECT data FROM hx_vip_orders
       WHERE status = 'pending' AND amount_idr = $1 AND expires_at > $2
       ORDER BY created_at DESC LIMIT 1`,
      [target, Date.now()]
    )) as Array<{ data: unknown }>;
    return rows.length > 0 ? parseJsonRow<VipOrderRecord>(rows[0].data) : null;
  }
  if (isRedisConfigured()) {
    const code = await redisCommand<string | null>(['GET', `${REDIS_AMOUNT_PREFIX}${target}`]);
    if (!code) return null;
    const order = await getVipOrder(code);
    if (!order || order.status !== 'pending' || order.amountIdr !== target) {
      await redisCommand(['DEL', `${REDIS_AMOUNT_PREFIX}${target}`]);
      return null;
    }
    return order;
  }
  const db = await readLocalVipDb();
  const now = Date.now();
  const found = Object.values(db.orders).find(
    (o) => o.status === 'pending' && now <= o.expiresAt && o.amountIdr === target
  );
  return found || null;
}

async function reserveUniqueAmount(baseAmountIdr: number): Promise<{ amountIdr: number; uniqueCode: number }> {
  for (let i = 0; i < 20; i++) {
    const uniqueCode = crypto.randomInt(100, 999);
    const candidate = baseAmountIdr + uniqueCode;
    const existing = await findPendingOrderByAmount(candidate);
    if (!existing) {
      return { amountIdr: candidate, uniqueCode };
    }
  }
  // Fallback wider range if busy
  const uniqueCode = crypto.randomInt(1000, 2999);
  return { amountIdr: baseAmountIdr + uniqueCode, uniqueCode };
}

export async function createVipOrder(opts: {
  planId: VipPlanId;
  discordUserId: string;
  discordUsername: string;
}): Promise<VipOrderRecord> {
  const plan = VIP_PLANS[opts.planId];
  if (!plan) {
    throw new Error('Invalid Premium plan');
  }
  let code = generateOrderCode();
  for (let i = 0; i < 5; i++) {
    const existing = await getVipOrder(code);
    if (!existing) break;
    code = generateOrderCode();
  }
  const { amountIdr, uniqueCode } = await reserveUniqueAmount(plan.amountIdr);
  const now = Date.now();
  const order: VipOrderRecord = {
    orderCode: code,
    planId: plan.id,
    planLabel: plan.label,
    durationDays: plan.durationDays,
    ttlHours: plan.ttlHours,
    baseAmountIdr: plan.amountIdr,
    amountIdr,
    uniqueCode,
    discordUserId: String(opts.discordUserId || '').trim().slice(0, 40),
    discordUsername: String(opts.discordUsername || 'unknown').trim().slice(0, 80),
    status: 'pending',
    createdAt: now,
    expiresAt: now + ORDER_TTL_MS,
    paidAt: null,
    issuedKey: null,
    keyExpiresAt: null,
    supporterName: null,
    paymentRef: null,
    paidAmountIdr: null,
    deliveredAt: null,
  };
  await saveVipOrder(order);
  if (isRedisConfigured()) {
    await redisCommand(['SET', `${REDIS_AMOUNT_PREFIX}${order.amountIdr}`, order.orderCode, 'EX', Math.floor(ORDER_TTL_MS / 1000)]);
  }
  return order;
}

export async function recordUnmatchedWebhook(entry: Omit<UnmatchedWebhookRecord, 'id' | 'receivedAt'>): Promise<void> {
  const rec: UnmatchedWebhookRecord = {
    id: crypto.randomBytes(6).toString('hex'),
    receivedAt: Date.now(),
    ...entry,
  };
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    await sql.transaction([
      sql.query(
        `INSERT INTO hx_vip_unmatched (id, received_at, data)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (id) DO NOTHING`,
        [rec.id, rec.receivedAt, JSON.stringify(rec)]
      ),
      sql.query(
        `DELETE FROM hx_vip_unmatched
         WHERE id NOT IN (SELECT id FROM hx_vip_unmatched ORDER BY received_at DESC LIMIT 50)`
      ),
    ]);
    return;
  }
  if (isRedisConfigured()) {
    await redisPipeline([
      ['LPUSH', REDIS_UNMATCHED_KEY, JSON.stringify(rec)],
      ['LTRIM', REDIS_UNMATCHED_KEY, 0, 49],
    ]);
    return;
  }
  const db = await readLocalVipDb();
  db.unmatched.unshift(rec);
  db.unmatched = db.unmatched.slice(0, 50);
  await writeLocalVipDb(db);
}

export async function fulfillVipOrder(opts: {
  orderCode: string;
  amountIdr: number;
  supporterName: string;
  paymentRef: string | null;
}): Promise<{ ok: boolean; reason: string; order?: VipOrderRecord; alreadyPaid?: boolean }> {
  const order = await getVipOrder(opts.orderCode);
  if (!order) {
    return { ok: false, reason: 'order_not_found' };
  }
  if (order.status === 'paid' && order.issuedKey) {
    return { ok: true, reason: 'already_paid', order, alreadyPaid: true };
  }
  if (opts.amountIdr < order.amountIdr) {
    return { ok: false, reason: `insufficient_amount_${opts.amountIdr}_lt_${order.amountIdr}`, order };
  }

  const note = `SociaBuzz ${order.orderCode} • ${order.planLabel} • ${order.discordUsername}`.slice(0, 120);
  const keyRec = await createLicenseKey({
    kind: 'vip',
    ttlHours: order.ttlHours,
    note,
    bindHwid: true,
    source: 'sociabuzz',
  });

  order.status = 'paid';
  order.paidAt = Date.now();
  order.issuedKey = keyRec.key;
  order.keyExpiresAt = keyRec.expiresAt;
  order.supporterName = opts.supporterName.slice(0, 80);
  order.paymentRef = opts.paymentRef ? opts.paymentRef.slice(0, 120) : null;
  order.paidAmountIdr = opts.amountIdr;
  order.deliveredAt = null;

  await saveVipOrder(order);
  if (isRedisConfigured()) {
    await redisPipeline([
      ['SADD', REDIS_UNDELIVERED_SET, order.orderCode],
      ['DEL', `${REDIS_AMOUNT_PREFIX}${order.amountIdr}`],
    ]);
  }
  return { ok: true, reason: 'fulfilled', order };
}

export async function listUndeliveredPaidOrders(): Promise<VipOrderRecord[]> {
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      `SELECT data FROM hx_vip_orders
       WHERE status = 'paid' AND issued_key IS NOT NULL AND delivered_at IS NULL
       ORDER BY paid_at ASC NULLS LAST LIMIT 25`
    )) as Array<{ data: unknown }>;
    const results: VipOrderRecord[] = [];
    for (const row of rows) {
      const parsed = parseJsonRow<VipOrderRecord>(row.data);
      if (parsed && parsed.status === 'paid' && parsed.issuedKey && !parsed.deliveredAt) {
        results.push(parsed);
      }
    }
    return results;
  }
  if (isRedisConfigured()) {
    const codes = (await redisCommand<string[]>(['SMEMBERS', REDIS_UNDELIVERED_SET])) || [];
    if (codes.length === 0) return [];
    const slice = codes.slice(0, 25);
    const raws = await redisPipeline<string | null>(
      slice.map((c) => ['GET', `${REDIS_ORDER_PREFIX}${normalizeOrderCode(c)}`])
    );
    const results: VipOrderRecord[] = [];
    const staleCodes: string[] = [];
    for (let i = 0; i < slice.length; i++) {
      const raw = raws[i];
      let order: VipOrderRecord | null = null;
      if (raw) {
        try {
          order = JSON.parse(raw) as VipOrderRecord;
        } catch {
          order = null;
        }
      }
      if (!order || order.status !== 'paid' || !order.issuedKey || order.deliveredAt) {
        staleCodes.push(slice[i]);
        continue;
      }
      results.push(order);
    }
    if (staleCodes.length > 0) {
      await redisCommand(['SREM', REDIS_UNDELIVERED_SET, ...staleCodes]);
    }
    return results;
  }
  const db = await readLocalVipDb();
  return Object.values(db.orders)
    .filter((o) => o.status === 'paid' && Boolean(o.issuedKey) && !o.deliveredAt)
    .slice(0, 25);
}

export async function markOrderDelivered(orderCode: string): Promise<VipOrderRecord | null> {
  const order = await getVipOrder(orderCode);
  if (!order) return null;
  order.deliveredAt = Date.now();
  await saveVipOrder(order);
  if (isRedisConfigured()) {
    await redisCommand(['SREM', REDIS_UNDELIVERED_SET, order.orderCode]);
  }
  return order;
}
